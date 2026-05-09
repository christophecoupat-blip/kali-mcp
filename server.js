/**
 * Serveur MCP – KALI (Conventions Collectives)
 * ADALTA – Perpignan
 *
 * Source : API officielle PISTE / Légifrance (même portail que le MCP Légifrance)
 * Transport : SSE pour Claude.ai Connectors
 * Déployé sur : Render
 *
 * Variables d'environnement (même clés que Légifrance) :
 *   LEGIFRANCE_CLIENT_ID     → Client ID PISTE
 *   LEGIFRANCE_CLIENT_SECRET → Client Secret PISTE
 *
 * Outils exposés :
 *   1. recherche_convention_collective → recherche par IDCC ou dénomination
 *   2. fetch_texte_convention          → texte complet d'une convention (id KALI)
 *   3. recherche_article_kali          → recherche d'articles dans les conventions
 */

import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { z } from "zod";

// ─────────────────────────────────────────────
// 1. CONFIGURATION
// ─────────────────────────────────────────────

const PORT = process.env.PORT || 3000;

const CLIENT_ID     = process.env.LEGIFRANCE_CLIENT_ID;
const CLIENT_SECRET = process.env.LEGIFRANCE_CLIENT_SECRET;

const TOKEN_URL = "https://oauth.piste.gouv.fr/api/oauth/token";
const API_BASE  = "https://api.piste.gouv.fr/dila/legifrance/lf-engine-app";

// ─────────────────────────────────────────────
// 2. GESTION DU TOKEN OAuth2 (cache mémoire)
// ─────────────────────────────────────────────

let tokenCache = { value: null, expiresAt: 0 };

async function getToken() {
  const now = Date.now();
  if (tokenCache.value && now < tokenCache.expiresAt - 30_000) {
    return tokenCache.value;
  }

  const resp = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type:    "client_credentials",
      client_id:     CLIENT_ID,
      client_secret: CLIENT_SECRET,
      scope:         "openid",
    }),
  });

  if (!resp.ok) {
    throw new Error(`PISTE auth error ${resp.status}: ${await resp.text()}`);
  }

  const data = await resp.json();
  tokenCache = {
    value:     data.access_token,
    expiresAt: now + (data.expires_in ?? 3600) * 1000,
  };
  return tokenCache.value;
}

// ─────────────────────────────────────────────
// 3. FONCTIONS D'APPEL API KALI
// ─────────────────────────────────────────────

async function kaliPost(endpoint, body) {
  const token = await getToken();
  const resp = await fetch(`${API_BASE}${endpoint}`, {
    method: "POST",
    headers: {
      Authorization:  `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept:         "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    throw new Error(`KALI API ${resp.status}: ${await resp.text()}`);
  }
  return resp.json();
}

// ── 3a. Formatage d'un résultat de convention ─────────────────────────────

function formatConvention(item) {
  const titre = item.titre ?? item.title ?? item.libelle ?? "—";
  const idcc  = item.nature === "IDCC" ? item.id : (item.idcc ?? "—");
  const cid   = item.cid ?? item.id ?? "—";
  const etat  = item.etat ?? item.etatJuridique ?? "—";

  return [
    `**Titre :** ${titre}`,
    `**IDCC :** ${idcc}`,
    `**Identifiant KALI :** ${cid}`,
    `**État :** ${etat}`,
    `**Date de début :** ${item.dateDebut ?? item.datePublication ?? "—"}`,
  ].join("\n");
}

// ─────────────────────────────────────────────
// 4. CRÉATION DU SERVEUR MCP
// ─────────────────────────────────────────────

function buildMcpServer() {
  const server = new McpServer({ name: "kali-mcp", version: "1.0.0" });

  // ── Outil 1 : recherche_convention_collective ──────────────────────────

  server.tool(
    "recherche_convention_collective",
    `Recherche une convention collective dans la base KALI (Légifrance) par :
- Numéro IDCC (ex: "1090" pour le commerce de détail non alimentaire)
- Dénomination (ex: "hôtels cafés restaurants", "bâtiment", "métallurgie")
Retourne les conventions correspondantes avec leur IDCC et leur identifiant KALI.`,
    {
      query:  z.string().min(2, "Requête trop courte"),
      nombre: z.number().int().min(1).max(20).default(10),
    },
    async ({ query, nombre }) => {
      // Détection : requête par IDCC (numérique) ou par dénomination
      const estIDCC = /^\d{4}$/.test(query.trim());

      const body = {
        recherche: {
          champs: [{
            typeChamp: estIDCC ? "NUM_IDCC" : "TITLE",
            criteres: [{
              typeRecherche: "TOUS_LES_MOTS_DANS_UN_CHAMP",
              valeur:        query,
              operateur:     "ET",
            }],
            operateur: "ET",
          }],
          pageNumber: 1,
          pageSize:   nombre,
          operateur:  "ET",
          sort:       "PERTINENCE",
          typePagination: "DEFAUT",
        },
        fond: "KALI_TEXT",
      };

      const data = await kaliPost("/search", body);

      const results = data.results ?? data.liste ?? [];
      if (!results.length) {
        return {
          content: [{ type: "text", text: `Aucune convention trouvée pour "${query}".` }],
        };
      }

      const total = data.totalResultNumber ?? results.length;
      const lines = results.map((r, i) => `${i + 1}.\n${formatConvention(r)}`);

      return {
        content: [{
          type: "text",
          text: `**${total} convention(s) trouvée(s) pour "${query}" — ${results.length} affichées :**\n\n` + lines.join("\n\n"),
        }],
      };
    }
  );

  // ── Outil 2 : fetch_texte_convention ──────────────────────────────────

  server.tool(
    "fetch_texte_convention",
    `Récupère le texte complet (ou la structure) d'une convention collective à partir de son identifiant KALI.
L'identifiant KALI commence par "KALICONT" (ex: "KALICONT000005635234").
Utiliser d'abord recherche_convention_collective pour obtenir l'identifiant.`,
    {
      id: z.string().regex(/^KALICONT\d+$/, "L'identifiant doit commencer par KALICONT suivi de chiffres"),
    },
    async ({ id }) => {
      const data = await kaliPost("/consult/kali/listArticles", {
        textCid: id,
        pageNumber: 1,
        pageSize: 50,
      });

      const articles = data.articles ?? data.liste ?? [];
      if (!articles.length) {
        // Fallback : récupérer les informations générales du texte
        const info = await kaliPost("/consult/kali", { textCid: id });

        return {
          content: [{
            type: "text",
            text: [
              `**Convention KALI : ${id}**`,
              `**Titre :** ${info.titre ?? info.title ?? "—"}`,
              `**Date début :** ${info.dateDebut ?? "—"}`,
              `**État :** ${info.etatJuridique ?? "—"}`,
              `\nAucun article trouvé dans cette convention.`,
            ].join("\n"),
          }],
        };
      }

      const lignes = articles.slice(0, 30).map(a =>
        `**Art. ${a.num ?? a.numero ?? "—"}** — ${a.titre ?? a.title ?? "Sans titre"}\n${a.texte ? a.texte.slice(0, 400) + (a.texte.length > 400 ? "…" : "") : ""}`
      );

      return {
        content: [{
          type: "text",
          text: `**Convention ${id} — ${articles.length} article(s) :**\n\n` + lignes.join("\n\n"),
        }],
      };
    }
  );

  // ── Outil 3 : recherche_article_kali ──────────────────────────────────

  server.tool(
    "recherche_article_kali",
    `Recherche des articles précis dans les conventions collectives KALI.
Exemples :
- "période d'essai cadre" → trouve les articles sur la période d'essai dans les CCN
- "ancienneté prime" → trouve les clauses de prime d'ancienneté
- "préavis licenciement" → trouve les durées de préavis conventionnels`,
    {
      query:  z.string().min(3, "Requête trop courte"),
      idcc:   z.string().optional().describe("Filtrer sur un IDCC précis (ex: '1090')"),
      nombre: z.number().int().min(1).max(20).default(10),
    },
    async ({ query, idcc, nombre }) => {
      const filtres = idcc
        ? [{ facette: "NUM_IDCC", valeur: idcc }]
        : [];

      const body = {
        recherche: {
          champs: [{
            typeChamp: "ARTICLE",
            criteres: [{
              typeRecherche: "TOUS_LES_MOTS_DANS_UN_CHAMP",
              valeur:        query,
              operateur:     "ET",
            }],
            operateur: "ET",
          }],
          filtres,
          pageNumber: 1,
          pageSize:   nombre,
          operateur:  "ET",
          sort:       "PERTINENCE",
          typePagination: "DEFAUT",
        },
        fond: "KALI_ARTICLE",
      };

      const data = await kaliPost("/search", body);
      const results = data.results ?? data.liste ?? [];

      if (!results.length) {
        return {
          content: [{ type: "text", text: `Aucun article KALI trouvé pour "${query}"${idcc ? ` dans IDCC ${idcc}` : ""}.` }],
        };
      }

      const total = data.totalResultNumber ?? results.length;
      const lignes = results.map((r, i) => {
        const titre   = r.titre ?? r.title ?? "Sans titre";
        const texte   = r.texte ? r.texte.slice(0, 300) + (r.texte.length > 300 ? "…" : "") : "";
        const ccn     = r.texteTitre ?? r.parentTitle ?? "";
        const idccVal = r.idcc ?? "";

        return [
          `${i + 1}. **${titre}**${idccVal ? ` (IDCC ${idccVal})` : ""}`,
          ccn ? `   *CCN : ${ccn}*` : "",
          texte ? `   ${texte}` : "",
        ].filter(Boolean).join("\n");
      });

      return {
        content: [{
          type: "text",
          text: `**${total} article(s) KALI pour "${query}" :**\n\n` + lignes.join("\n\n"),
        }],
      };
    }
  );

  return server;
}

// ─────────────────────────────────────────────
// 5. SERVEUR EXPRESS + SSE
// ─────────────────────────────────────────────

const app = express();
app.use(express.json());

const transports = new Map();

app.get("/sse", async (req, res) => {
  const transport = new SSEServerTransport("/messages", res);
  const sessionId = transport.sessionId;
  transports.set(sessionId, transport);
  res.on("close", () => transports.delete(sessionId));
  await buildMcpServer().connect(transport);
  console.log(`Session ${sessionId} ouverte.`);
});

app.post("/messages", async (req, res) => {
  const transport = transports.get(req.query.sessionId);
  if (!transport) return res.status(404).json({ error: "Session introuvable." });
  await transport.handlePostMessage(req, res, req.body);
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "kali-mcp", timestamp: new Date().toISOString() });
});

// ─────────────────────────────────────────────
// 6. DÉMARRAGE
// ─────────────────────────────────────────────

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error("⚠️  Variables manquantes : LEGIFRANCE_CLIENT_ID et LEGIFRANCE_CLIENT_SECRET");
  process.exit(1);
}

app.listen(PORT, () => {
  console.log(`✅ Serveur MCP KALI démarré sur le port ${PORT}`);
  console.log(`   SSE   → http://localhost:${PORT}/sse`);
  console.log(`   Santé → http://localhost:${PORT}/health`);
});
