import crypto from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

import {
  appendAuditLog,
  createApiKeyRecord,
  defaultWorkspacePolicy,
  getAuthenticatedUser,
  getStore,
  organizationSummary,
  recordRequestEvent,
  saveStoreState,
  slugify,
  verifySameOrigin,
} from '@/lib/server-store'

export async function POST(request: NextRequest) {
  const startedAt = performance.now()
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Origin not permitted' }, { status: 403 })
  }
  const user = getAuthenticatedUser(request)
  if (!user) {
    return NextResponse.json({ detail: 'Authentication required' }, { status: 401 })
  }

  let body: { name?: unknown }
  try {
    body = (await request.json()) as { name?: unknown }
  } catch {
    return NextResponse.json({ detail: 'Invalid JSON payload' }, { status: 400 })
  }

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > 255) {
    return NextResponse.json({ detail: 'Organization name is required' }, { status: 422 })
  }

  const store = getStore()
  const org = {
    ...defaultWorkspacePolicy(),
    id: `org_${crypto.randomBytes(8).toString('hex')}`,
    owner_user_id: user.id,
    name,
    slug: `${slugify(name)}-${crypto.randomBytes(3).toString('hex')}`,
    avatar_color: '#d8dedb',
    status: 'active',
    created_at: new Date().toISOString(),
  }

  store.organizations.set(org.id, org)
  const { secret } = createApiKeyRecord(org.id, 'Initial organization key')

  appendAuditLog(org.id, user, 'workspace.created', `Created organization "${org.name}"`)
  recordRequestEvent(org.id, 'POST', '/v1/dashboard/organizations', 201, performance.now() - startedAt)
  saveStoreState()

  return NextResponse.json(
    {
      ...organizationSummary(org),
      one_time_key: secret,
    },
    { status: 201 },
  )
}
