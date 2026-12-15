# Denivapx architecture

Denivapx is split into four independently understandable surfaces:

- The root Next.js App Router frontend is the management UI and preview. `app/layout.tsx` owns metadata and global CSS, `app/page.tsx` is the route entry, and `app/dashboard.tsx` is the client-side control-plane experience.
- `denivapx-server/` is the canonical Python API service. It owns authentication, versioned routes, validation, services, local storage, the Cloudflare R2 provider boundary, and the future SQL/Neon persistence layer.
- `denivapx-sdk/` is the installable Python client package.
- `denivapx-js/` is the installable, type-safe npm package named `denivapx` for JavaScript and TypeScript applications.

The initial server slice uses local filesystem storage through `app/services/storage_service.py`. The reusable local adapter and the Cloudflare R2 adapter are both under `app/services/`, so there is no competing root-level backend folder. The API routes can switch providers without changing SDK calls. Credentials belong in `.env` or deployment secrets, never in source files.

The current API and SDK slices are executable foundations, not the completed production platform. Durable organizations, hashed rotating application credentials, SQL migrations, quotas, presigned R2 uploads, audit logs, archive workflows, and background jobs are the next backend milestones. The Next.js dashboard still uses client-side preview state and history navigation; its route shell is ready for server-backed page data.
