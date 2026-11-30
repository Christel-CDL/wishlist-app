// Mise à jour instantanée (Server-Sent Events) : chaque page ouverte sur une liste reçoit « maj »
// dès qu'une envie est ajoutée, modifiée, prise ou reçue, et recharge alors la liste.
const BATTEMENT_MS = 25_000; // un commentaire régulier garde la connexion ouverte derrière les proxys
const MAX_PAR_LISTE = 200;

export function creerDiffuseur() {
  const abonnes = new Map(); // liste_id -> Set(res)

  const battement = setInterval(() => {
    for (const ensemble of abonnes.values()) for (const res of ensemble) res.write(": ok\n\n");
  }, BATTEMENT_MS);
  battement.unref();

  return {
    abonner(req, res, listeId) {
      const ensemble = abonnes.get(listeId) ?? new Set();
      if (ensemble.size >= MAX_PAR_LISTE) {
        res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("trop de connexions");
      }
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        "X-Content-Type-Options": "nosniff",
      });
      res.write("retry: 5000\n\n");
      ensemble.add(res);
      abonnes.set(listeId, ensemble);
      req.on("close", () => {
        ensemble.delete(res);
        if (ensemble.size === 0) abonnes.delete(listeId);
      });
    },

    publier(listeId) {
      const ensemble = abonnes.get(listeId);
      if (!ensemble) return;
      for (const res of ensemble) res.write("event: maj\ndata: {}\n\n");
    },
  };
}
