# kali-mcp — Serveur MCP pour KALI (Conventions Collectives)

Serveur MCP exposant la base KALI de Légifrance à Claude via l'API officielle PISTE.
Développé pour **ADALTA** — Perpignan.

## Outils exposés

| Outil | Description |
|-------|-------------|
| `recherche_convention_collective` | Recherche par IDCC ou dénomination |
| `fetch_texte_convention` | Texte complet d'une convention (id KALICONT...) |
| `recherche_article_kali` | Recherche d'articles dans les conventions |

## Variables d'environnement

**Mêmes clés que le MCP Légifrance** — aucune nouvelle inscription requise.

| Clé | Valeur |
|-----|--------|
| `LEGIFRANCE_CLIENT_ID` | Votre Client ID PISTE (portail-api.piste.gouv.fr) |
| `LEGIFRANCE_CLIENT_SECRET` | Votre Client Secret PISTE |

## Déploiement Render

1. GitHub → nouveau repo `kali-mcp` → uploader les 3 fichiers
2. Render → New Web Service → connecter `kali-mcp`
   - Build : `npm install`
   - Start : `npm start`
   - Instance : Free
3. Environment Variables : `LEGIFRANCE_CLIENT_ID` + `LEGIFRANCE_CLIENT_SECRET`
4. Claude.ai → Connectors :
   - Name : `KALI Conventions`
   - URL : `https://kali-mcp.onrender.com/sse`

## Exemples d'utilisation

```
Recherche la convention collective HCR (IDCC 1979)
```
```
Quels sont les articles sur la période d'essai dans l'IDCC 1090 ?
```
```
Fetch convention KALICONT000005635234
```
