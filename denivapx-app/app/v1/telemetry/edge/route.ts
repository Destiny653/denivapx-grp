import crypto from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

import {
  addUnmeteredEgress,
  findImageByObjectKey,
  getConfig,
  getStore,
  incrementEdgeCacheHit,
  incrementReadOp,
  recordRequestEvent,
  requireApiKey,
  saveStoreState,
} from '@/lib/server-store'

type IncomingEdgeEvent = {
  organization_id?: unknown
  object_key?: unknown
  cache_status?: unknown
  count?: unknown
  bytes?: unknown
}

function timingSafeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

/**
 * Edge cache telemetry ingestion endpoint.
 * Edge workers / log exporters send batched HIT and MISS events so the control plane tracks:
 *   - HIT  -> edge_cache_hits (no Class B origin read_op billed)
 *   - MISS -> read_ops.fetch  (Class B origin read_op counted)
 * Both increment unmetered egress bytes ($0.00).
 */
export async function POST(request: NextRequest) {
  const startedAt = performance.now()
  const config = getConfig()
  const edgeSecretHeader = request.headers.get('x-dvx-edge-secret')?.trim() || ''

  let trustedEdgeCaller = false
  let scopedOrgId: string | null = null

  if (config.edgeTelemetrySecret && edgeSecretHeader && timingSafeMatch(edgeSecretHeader, config.edgeTelemetrySecret)) {
    trustedEdgeCaller = true
  } else {
    const auth = requireApiKey(request)
    if (!auth.ok) {
      return NextResponse.json(
        { detail: 'Valid X-DVX-Edge-Secret header or workspace bearer token required' },
        { status: 401 },
      )
    }
    scopedOrgId = auth.organizationId
  }

  let body: { events?: unknown }
  try {
    body = (await request.json()) as { events?: unknown }
  } catch {
    return NextResponse.json({ detail: 'Invalid JSON payload' }, { status: 400 })
  }

  if (!Array.isArray(body.events) || body.events.length === 0) {
    return NextResponse.json({ detail: 'events must be a non-empty array' }, { status: 422 })
  }
  if (body.events.length > 500) {
    return NextResponse.json({ detail: 'Maximum 500 events per telemetry batch' }, { status: 413 })
  }

  const store = getStore()
  let accepted = 0
  let cacheHits = 0
  let originReads = 0
  let egressBytes = 0

  for (const raw of body.events as IncomingEdgeEvent[]) {
    if (!raw || typeof raw !== 'object') continue
    const statusRaw = typeof raw.cache_status === 'string' ? raw.cache_status.toUpperCase() : ''
    if (statusRaw !== 'HIT' && statusRaw !== 'MISS') continue

    const countNum = raw.count === undefined ? 1 : Number(raw.count)
    if (!Number.isFinite(countNum) || countNum < 1 || countNum > 1_000_000) continue
    const count = Math.round(countNum)

    const bytesNum = raw.bytes === undefined ? 0 : Number(raw.bytes)
    const bytes = Number.isFinite(bytesNum) && bytesNum > 0 ? Math.min(bytesNum, 100 * 1024 ** 3) : 0

    let targetOrgId: string | null = null
    if (typeof raw.organization_id === 'string' && raw.organization_id.trim()) {
      targetOrgId = raw.organization_id.trim()
    } else if (typeof raw.object_key === 'string' && raw.object_key.trim()) {
      const matched = findImageByObjectKey(raw.object_key)
      if (matched) {
        targetOrgId = matched.image.organization_id
      } else {
        const prefix = raw.object_key.replace(/^\/+/, '').split('/')[0]
        if (prefix && store.organizations.has(prefix)) targetOrgId = prefix
      }
    } else if (scopedOrgId) {
      targetOrgId = scopedOrgId
    }

    if (!targetOrgId || !store.organizations.has(targetOrgId)) continue
    if (!trustedEdgeCaller && targetOrgId !== scopedOrgId) {
      return NextResponse.json(
        { code: 'DVX_ORIGIN_FORBIDDEN', detail: 'API key cannot report telemetry for another organization' },
        { status: 403 },
      )
    }

    if (statusRaw === 'HIT') {
      incrementEdgeCacheHit(targetOrgId, count, bytes)
      cacheHits += count
    } else {
      addUnmeteredEgress(targetOrgId, bytes)
      incrementReadOp(targetOrgId, 'fetch', count)
      originReads += count
    }
    egressBytes += bytes
    accepted += 1
  }

  saveStoreState()
  if (scopedOrgId) {
    recordRequestEvent(scopedOrgId, 'POST', '/v1/telemetry/edge', 202, performance.now() - startedAt)
  }

  return NextResponse.json(
    {
      accepted,
      cache_hits: cacheHits,
      origin_reads: originReads,
      egress_bytes_unmetered: egressBytes,
    },
    { status: 202 },
  )
}
