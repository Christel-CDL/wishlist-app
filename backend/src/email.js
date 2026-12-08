// Envoi des e-mails par l'API transactionnelle de Brevo (compte expertform.fr, partagé).
// Un compteur quotidien protège le quota commun : au-delà de EMAIL_QUOTA_JOUR, l'envoi est refusé.
// reserve : nombre d'e-mails gardés pour les liens de connexion (les invitations s'arrêtent avant).
// En développement (DEV_LOG_LINKS=1), le message est affiché dans la console au lieu d'être envoyé.
export function creerEnvoyeur(config, db) {
  const lire = db.prepare("SELECT n FROM compteur_emails WHERE jour = ?");
  const incrementer = db.prepare(
    "INSERT INTO compteur_emails (jour, n) VALUES (?, 1) ON CONFLICT(jour) DO UPDATE SET n = n + 1"
  );

  return async function envoyerEmail({ a, sujet, texte, html, repondreA, nomExpediteur, reserve = 0 }) {
    const jour = new Date().toISOString().slice(0, 10);
    const n = lire.get(jour)?.n ?? 0;
    if (n >= config.quotaJour - reserve) throw Object.assign(new Error(`quota quotidien atteint (${config.quotaJour})`), { quota: true });

    if (config.devLogLinks) {
      console.log(`[DEV] e-mail à ${a} – ${sujet}\n${texte}`);
      incrementer.run(jour);
      return;
    }

    const reponse = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": config.brevoApiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { email: config.mailFrom, name: nomExpediteur || config.mailFromNom },
        to: [{ email: a }],
        ...(repondreA ? { replyTo: { email: repondreA } } : {}),
        subject: sujet,
        textContent: texte,
        htmlContent: html,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!reponse.ok) throw new Error(`Brevo ${reponse.status} : ${(await reponse.text()).slice(0, 200)}`);
    incrementer.run(jour);
  };
}
