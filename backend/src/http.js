// Petits outils HTTP communs : réponses JSON et HTML, lecture du corps, cookies.
const MAX_BODY = 8192; // octets

const ENTETES_SECURITE = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
};

export function erreur(status, message) {
  return Object.assign(new Error(message), { status });
}

export function envoyerJson(res, status, corps, entetes = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...ENTETES_SECURITE, ...entetes });
  res.end(JSON.stringify(corps));
}

export function envoyerHtml(res, status, html, entetes = {}) {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; form-action 'self'",
    ...ENTETES_SECURITE,
    ...entetes,
  });
  res.end(html);
}

export function rediriger(res, url, entetes = {}) {
  res.writeHead(303, { Location: url, ...ENTETES_SECURITE, ...entetes });
  res.end();
}

export function echapperHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// Lit le corps : JSON ou formulaire (application/x-www-form-urlencoded).
export function lireCorps(req) {
  return new Promise((resolve, reject) => {
    let taille = 0;
    const morceaux = [];
    req.on("data", (m) => {
      taille += m.length;
      if (taille > MAX_BODY) {
        reject(erreur(413, "trop_gros"));
        req.destroy();
        return;
      }
      morceaux.push(m);
    });
    req.on("end", () => {
      const brut = Buffer.concat(morceaux).toString("utf8");
      if (!brut) return resolve({});
      const type = String(req.headers["content-type"] ?? "");
      if (type.startsWith("application/x-www-form-urlencoded")) {
        return resolve(Object.fromEntries(new URLSearchParams(brut)));
      }
      try {
        const v = JSON.parse(brut);
        resolve(v && typeof v === "object" && !Array.isArray(v) ? v : {});
      } catch {
        reject(erreur(400, "json"));
      }
    });
    req.on("error", reject);
  });
}

export function lireCookies(req) {
  const cookies = {};
  for (const morceau of String(req.headers.cookie ?? "").split(";")) {
    const i = morceau.indexOf("=");
    if (i > 0) cookies[morceau.slice(0, i).trim()] = morceau.slice(i + 1).trim();
  }
  return cookies;
}
