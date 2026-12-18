/**
 * SettingsService — wraps per-context settings, meeting-types and theme
 * endpoints. Workspace/context lifecycle (list/create/switch/git) lives in
 * ContextService.
 *
 * Per-context settings + meeting-types:
 *   GET    /api/contexts/:id/settings               → getSettings(id)
 *   PUT    /api/contexts/:id/settings    {…}        → saveSettings(id, body)
 *   GET    /api/contexts/:id/meeting-types          → getMeetingTypes(id)
 *   PUT    /api/contexts/:id/meeting-types {types}  → saveMeetingTypes(id, types)
 *
 * Themes:
 *   GET    /api/themes                              → listThemes()
 *   POST   /api/themes  {from,name}                 → createTheme(data)
 *   PUT    /api/themes/:id {name,vars}              → updateTheme(id, body)
 *   DELETE /api/themes/:id                          → removeTheme(id)
 *
 * Exposed as named export `SettingsService` and via `window["week-note-services"].SettingsService`.
 */
import { apiRequest as req } from '/services/_shared/http.js';


const enc = encodeURIComponent;

export const SettingsService = {
    getSettings:      (id)         => req('GET', `/api/contexts/${enc(id)}/settings`),
    saveSettings:     (id, body)   => req('PUT', `/api/contexts/${enc(id)}/settings`, body),
    getMeetingTypes:  (id)         => req('GET', `/api/contexts/${enc(id)}/meeting-types`),
    saveMeetingTypes: (id, types)  => req('PUT', `/api/contexts/${enc(id)}/meeting-types`, { types }),
    listMcpTokens:    (id)         => req('GET', `/api/contexts/${enc(id)}/mcp-tokens`),
    generateMcpToken: (id, body)   => req('POST', `/api/contexts/${enc(id)}/mcp-tokens`, body),
    updateMcpToken:   (id, tokenId, body) => req('PUT', `/api/contexts/${enc(id)}/mcp-tokens/${enc(tokenId)}`, body),
    revokeMcpToken:   (id, tokenId) => req('DELETE', `/api/contexts/${enc(id)}/mcp-tokens/${enc(tokenId)}`),
    listMcpApprovals: (id) => req('GET', `/api/contexts/${enc(id)}/mcp-approvals`),
    decideMcpApproval: (id, requestId, decision) => req('POST', `/api/contexts/${enc(id)}/mcp-approvals/${enc(requestId)}`, { decision }),

    listThemes:  ()         => req('GET',    '/api/themes'),
    createTheme: (data)     => req('POST',   '/api/themes', data),
    updateTheme: (id, body) => req('PUT',    `/api/themes/${enc(id)}`, body),
    removeTheme: (id)       => req('DELETE', `/api/themes/${enc(id)}`),
};
