/**
 * api.js
 * ------
 * Kleiner Wrapper um fetch() für alle Aufrufe der FinanceHelper-API.
 *   - sendet/empfängt JSON
 *   - schickt das Login-Cookie automatisch mit
 *   - leitet bei 401 (nicht eingeloggt) zur Login-Seite weiter
 *   - wirft bei Fehlern ein ApiError-Objekt mit Feldfehlern (für Formulare)
 */

/** Fehlerobjekt mit HTTP-Status und optionalen Feldfehlern { feld: "Meldung" } */
class ApiError extends Error {
  constructor(message, status, fieldErrors = {}) {
    super(message);
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

/**
 * Führt einen API-Aufruf aus.
 * @param {string} path   z. B. "/accounts" (das Präfix /api wird ergänzt)
 * @param {object} [options] { method, body, redirectOn401 }
 * @returns {Promise<any>} die JSON-Antwort des Servers
 */
async function api(path, { method = 'GET', body, redirectOn401 = true } = {}) {
  let response;
  try {
    response = await fetch('/api' + path, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    // Netzwerkfehler (Server nicht erreichbar)
    throw new ApiError('Server nicht erreichbar. Bitte später erneut versuchen.', 0);
  }

  // Nicht eingeloggt -> zur Login-Seite
  if (response.status === 401 && redirectOn401) {
    window.location.href = '/login';
    throw new ApiError('Bitte einloggen.', 401);
  }

  // Leere Antwort (z. B. 204 nach DELETE)
  if (response.status === 204) return null;

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data.error || 'Unbekannter Fehler', response.status, data.errors || {});
  }
  return data;
}

// Global verfügbar machen (kein Build-Schritt, daher keine ES-Module nötig)
window.api = api;
window.ApiError = ApiError;
