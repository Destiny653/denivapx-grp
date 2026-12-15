# Denivapx Delivery Outcomes

## 1. Professional image hosting dashboard
- Provide a dynamic dashboard for an image hosting provider named denivapx.
- Use a gray, white, and black theme with no rounded corners.
- Show organization context, operational status, storage usage, upload limits, API request activity, and recent uploads.
- Use clear navigation for overview, images, API access, and settings.

## 2. Organization access and token workflow
- An organization can create an account and receive access tokens for authenticated upload usage.
- The product exposes token creation, masked token display, last-used context, and revoke affordances in the API access surface.
- The SDK/API usage example must show token-based upload and the response URL.

## 3. Image upload and delivery contract
- Uploads accept images and return a delivery URL plus image metadata.
- Title and description are optional.
- Clients can choose image names based on title or image ID.
- Image metadata is stored in Neon; file bytes use local storage in development or Cloudflare R2 when configured.

## 4. Configurable storage and limits
- Storage usage and maximum upload size are visible and configurable.
- Configuration must not be presented as static-only behavior; include provider, filename strategy, maximum file size, allowed formats, and storage limit controls.
- Cloudflare R2 is supported without changing the public upload contract.

## 5. Backend and persistence
- Document the Python FastAPI service, SQLAlchemy metadata persistence, and configured storage providers.
- Neon stores application metadata; image file bytes are stored outside Neon.
- Include route, response, and SDK examples so a client can implement against the service.

## 6. Previewable, maintainable implementation
- Provide a working preview on the managed runtime.
- Keep the code structured into reusable components and typed data instead of one oversized file.
- Provide the required `/manus-routes.json` manifest and run diagnostics/build checks before delivery.

## 7. Multi-organization account control

- Provide an organization directory where each organization can be selected independently.
- Each organization creates an isolated account with its own scoped access key for SDK configuration and image upload.
- Selecting an organization opens a detail view with the organization access key, status, storage policy, image count, and upload history.
- The selected organization’s image library must be scoped to that organization and expose a column-based preview of image files.
- Allow creation of a new organization account from the directory and generate its first access key automatically.

## 8. Authenticated access surfaces

- Unauthenticated visitors must reach a proper login page before accessing dashboards.
- Admin login must accept the configured admin email and password and open the full control-plane dashboard.
- Organization login must accept a selected organization access key and open only that organization’s authenticated dashboard.
- Sessions must persist for the preview, and the profile control must provide a working logout action.
