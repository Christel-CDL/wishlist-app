// Lecture et contrôle des variables d'environnement.
// En production, une variable manquante empêche le démarrage (message « DÉMARRAGE IMPOSSIBLE » dans le journal).
export function lireConfig(env = process.env) {
  const prod = env.NODE_ENV === "production";
  const config = {
    prod,
    appUrl: String(env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, ""),
    // Adresses autorisées à se connecter, séparées par des virgules. Vide = personne.
    comptesAutorises: new Set(
      String(env.COMPTES_AUTORISES ?? "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    ),
    brevoApiKey: env.BREVO_API_KEY ?? "",
    mailFrom: env.MAIL_FROM ?? "wishlist@expertform.fr",
    mailFromNom: env.MAIL_FROM_NOM ?? "Wishlist",
    quotaJour: Number(env.EMAIL_QUOTA_JOUR ?? 50),
    lienMinutes: Number(env.LOGIN_LINK_MINUTES ?? 15),
    sessionJours: Number(env.SESSION_DAYS ?? 30),
    devLogLinks: env.DEV_LOG_LINKS === "1",
    // Reprise de l'ancienne version Firebase (bouton « Reprendre ma liste »), réservée à une adresse.
    // Ces valeurs ne sont pas secrètes : elles figuraient déjà dans la page publique de l'ancienne version.
    importFirebase:
      env.FIREBASE_IMPORT_PROJET && env.FIREBASE_IMPORT_CLE && env.FIREBASE_IMPORT_EMAIL
        ? { projet: env.FIREBASE_IMPORT_PROJET, cle: env.FIREBASE_IMPORT_CLE, email: env.FIREBASE_IMPORT_EMAIL.trim().toLowerCase() }
        : null,
  };

  const manques = [];
  if (prod) {
    if (config.devLogLinks) manques.push("DEV_LOG_LINKS doit être absent en production");
    if (!config.brevoApiKey) manques.push("BREVO_API_KEY manquante");
    if (!config.appUrl.startsWith("https://")) manques.push("APP_URL doit commencer par https://");
    if (config.comptesAutorises.size === 0) manques.push("COMPTES_AUTORISES vide");
  }
  for (const [nom, v] of [["EMAIL_QUOTA_JOUR", config.quotaJour], ["LOGIN_LINK_MINUTES", config.lienMinutes], ["SESSION_DAYS", config.sessionJours]]) {
    if (!Number.isFinite(v) || v <= 0) manques.push(`${nom} invalide`);
  }
  if (manques.length) throw new Error(manques.join(" ; "));
  return config;
}
