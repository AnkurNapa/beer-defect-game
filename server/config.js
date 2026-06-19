// Central config. Real secrets (host token) arrive with the session model in
// Phase 1; this stays intentionally tiny for now.

export const config = {
  port: Number(process.env.PORT) || 3000,
  isDev: process.env.NODE_ENV !== 'production',
};
