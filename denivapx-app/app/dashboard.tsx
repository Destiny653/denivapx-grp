'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Database,
  Download,
  Eye,
  FileImage,
  Globe,
  HardDrive,
  History,
  KeyRound,
  LockKeyhole,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sliders,
  Trash2,
  Upload,
  UserRound,
  X,
} from 'lucide-react'

import { API_BASE_URL } from '@/lib/api'

type View = 'overview' | 'images' | 'api-access' | 'settings' | 'organizations' | 'org-detail'
type SettingsTab = 'optimization' | 'delivery' | 'storage' | 'webhooks' | 'governance'
type DashboardUser = { id: string; email: string; name: string; role: 'admin' | 'organization' }
type DvxStorageDriver = 'DVX_OBJECT_STORE' | 'DVX_LOCAL_FS'
type WebhookEventType = 'image.uploaded' | 'image.deleted' | 'storage.threshold_reached' | 'workspace.updated'

type Organization = {
  id: string
  name: string
  slug: string
  initials: string
  color: string
  status: string
  access_key: string
  created: string
  last_active: string | null
  image_count: number
  storage_used_bytes: number
  storage_limit_bytes: number
  storage_driver?: DvxStorageDriver
}

type ImageVariant = {
  name: 'thumb' | 'medium'
  width: number
  height: number
  size_bytes: number
  content_type: string
  url: string
}

type ImageRecord = {
  id: string
  filename: string
  title: string | null
  description: string | null
  content_type: string
  size_bytes: number
  original_size_bytes?: number
  savings_pct?: number
  width?: number
  height?: number
  exif_stripped?: boolean
  version?: string
  url: string
  variants?: ImageVariant[]
  created_at: string
}

type ApiKey = {
  id: string
  name: string
  prefix: string
  created_at: string
  last_used_at: string | null
  revoked: boolean
}

type CdnCacheMode = 'cloudflare_custom_domain' | 'r2_dev_unoptimized' | 'origin_direct'

type WorkspaceSettings = {
  filename_strategy: 'title' | 'id'
  max_upload_bytes: number
  storage_limit_bytes: number
  monthly_write_ops_limit: number
  monthly_read_ops_limit: number
  monthly_spend_cap_usd: number
  provider: string
  storage_driver: DvxStorageDriver
  allowed_extensions: string[]
  auto_convert_format: 'original' | 'webp' | 'avif' | 'jpeg' | 'png'
  compression_quality: number
  lossless: boolean
  max_width: number
  max_height: number
  strip_exif: boolean
  generate_variants: boolean
  custom_domain: string | null
  effective_cdn_base_url?: string | null
  cdn_env_configured?: boolean
  cdn_source?: 'workspace_custom_domain' | 'server_env' | 'origin_fallback'
  cdn_cache_mode?: CdnCacheMode
  allowed_origins: string[]
  enforce_origin_allowlist: boolean
  require_signed_urls: boolean
  url_ttl_seconds: number
  cache_control_ttl_seconds: number
  cache_mode?: 'immutable' | 'revalidate'
  effective_cache_control?: string
  has_edge_telemetry_secret?: boolean
  object_store_endpoint: string | null
  object_store_bucket: string | null
  object_store_region: string | null
  has_object_store_credentials: boolean
  retention_days: number | null
  capacity_policy: 'block' | 'prune_oldest'
  alert_threshold_pct: number
  webhook_url: string | null
  has_webhook_secret: boolean
  webhook_events: WebhookEventType[]
}

type RateCard = {
  storage_gb_month_usd: number
  write_ops_per_1m_usd: number
  read_ops_per_1m_usd: number
  egress_usd: number
  delete_ops_usd: number
}

type CacheStatsSummary = {
  total_image_requests: number
  cache_hits: number
  app_cache_hits: number
  edge_304_hits: number
  cache_misses: number
  r2_get_operations: number
  coalesced_requests: number
  cache_hit_ratio: number
  cache_invalidations: number
  avg_delivery_time_ms: number
  bytes_served_from_cache: number
  bytes_retrieved_from_r2: number
  app_cache_entries: number
  app_cache_bytes: number
  app_cache_max_bytes: number
  cache_errors: number
}

type MeteringSummary = {
  billing_month: string
  storage_gb_months: number
  projected_storage_gb_months: number
  allocated_storage_gb: number
  storage_used_bytes: number
  storage_utilization_pct: number
  write_ops_total: number
  write_ops_limit: number
  write_ops_breakdown: Record<string, number>
  read_ops_total: number
  read_ops_limit: number
  read_ops_breakdown: Record<string, number>
  edge_cache_hits: number
  egress_bytes_unmetered: number
  cache_stats?: CacheStatsSummary
  rate_card: RateCard
  estimated_cost: {
    storage_overage_usd: number
    write_ops_overage_usd: number
    read_ops_overage_usd: number
    egress_usd: number
    delete_ops_usd: number
    total_usd: number
    spend_cap_usd: number
  }
}

type AuditLogRecord = {
  id: string
  organization_id: string
  actor_id: string
  actor_email: string
  actor_role: string
  action: string
  summary: string
  created_at: string
}

type WebhookDeliveryRecord = {
  id: string
  event: WebhookEventType
  target_url: string
  status: 'delivered' | 'failed' | 'blocked'
  status_code: number | null
  created_at: string
}

type RequestRecord = {
  method: string
  route: string
  status: number
  duration_ms: number
  created_at: string
}

type DashboardPayload = {
  user: DashboardUser
  organization: Organization | null
  organizations: Organization[]
  images: ImageRecord[]
  api_keys: ApiKey[]
  settings: WorkspaceSettings | null
  storage_provider: string
  rate_card?: RateCard
  metering?: MeteringSummary | null
  audit_logs?: AuditLogRecord[]
  webhook_deliveries?: WebhookDeliveryRecord[]
  metrics: {
    image_count: number
    storage_bytes: number
    storage_saved_bytes?: number
    active_api_keys: number
    requests_30d: number
  }
  recent_requests: RequestRecord[]
  one_time_key: string | null
}

const ACTIVE_ORG_STORAGE_KEY = 'dvx_active_org_id'

type DashboardProps = { user: DashboardUser }

const navItems: { id: View; label: string; icon: typeof Activity }[] = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'images', label: 'Images', icon: FileImage },
  { id: 'organizations', label: 'Organizations', icon: Building2 },
  { id: 'api-access', label: 'API access', icon: KeyRound },
  { id: 'settings', label: 'Settings', icon: Settings2 },
]

const viewTitles: Record<View, string> = {
  overview: 'Overview',
  images: 'Image library',
  organizations: 'Organizations',
  'org-detail': 'Organization detail',
  'api-access': 'API access',
  settings: 'Workspace settings',
}

function routeState(pathname: string): { view: View; orgId?: string } {
  const parts = pathname.split('/').filter(Boolean)
  if (parts[0] === 'organizations' && parts[1]) return { view: 'org-detail', orgId: parts[1] }
  if (parts[0] === 'organizations') return { view: 'organizations' }
  if (parts[0] === 'images' || parts[0] === 'api-access' || parts[0] === 'settings') {
    return { view: parts[0] as View }
  }
  return { view: 'overview' }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

function formatDate(value: string | null): string {
  if (!value) return 'No API activity'
  return new Date(value).toLocaleString()
}

function formatAgo(value: string): string {
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60_000))
  if (elapsedMinutes < 1) return 'Just now'
  if (elapsedMinutes < 60) return `${elapsedMinutes} min ago`
  const elapsedHours = Math.floor(elapsedMinutes / 60)
  if (elapsedHours < 24) return `${elapsedHours} hr ago`
  return `${Math.floor(elapsedHours / 24)} days ago`
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE_URL}/v1${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...init.headers,
    },
  })
  if (!response.ok) {
    let message = `Request failed (${response.status})`
    try {
      const body = (await response.json()) as { code?: string; detail?: string; message?: string }
      const prefix = body.code ? `[${body.code}] ` : ''
      message = `${prefix}${body.detail || body.message || message}`
    } catch {
      message = response.statusText || message
    }
    throw new Error(message)
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

function App({ user }: DashboardProps) {
  const [activeView, setActiveView] = useState<View>('overview')
  const [activeSettingsTab, setActiveSettingsTab] = useState<SettingsTab>('optimization')
  const [activeOrgId, setActiveOrgId] = useState('')
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [organizationModalOpen, setOrganizationModalOpen] = useState(false)
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [newOrganizationName, setNewOrganizationName] = useState('')
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadDescription, setUploadDescription] = useState('')
  const [oneTimeKey, setOneTimeKey] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [saving, setSaving] = useState(false)
  const [reoptimizing, setReoptimizing] = useState(false)
  const [confirmDeleteImageId, setConfirmDeleteImageId] = useState<string | null>(null)
  const [confirmRevokeKeyId, setConfirmRevokeKeyId] = useState<string | null>(null)
  const [previewImage, setPreviewImage] = useState<ImageRecord | null>(null)

  // Settings state
  const [filenameStrategy, setFilenameStrategy] = useState<'title' | 'id'>('title')
  const [maxUploadBytes, setMaxUploadBytes] = useState(10 * 1024 * 1024)
  const [storageLimitBytes, setStorageLimitBytes] = useState(5 * 1024 ** 3)
  const [monthlyWriteOpsLimit, setMonthlyWriteOpsLimit] = useState(1_000_000)
  const [monthlyReadOpsLimit, setMonthlyReadOpsLimit] = useState(10_000_000)
  const [monthlySpendCapUsd, setMonthlySpendCapUsd] = useState(25)
  const [allowedExtensions, setAllowedExtensions] = useState<string[]>([])
  // Optimization settings
  const [autoConvertFormat, setAutoConvertFormat] = useState<'original' | 'webp' | 'avif' | 'jpeg' | 'png'>('webp')
  const [compressionQuality, setCompressionQuality] = useState(82)
  const [lossless, setLossless] = useState(false)
  const [maxWidth, setMaxWidth] = useState(4000)
  const [maxHeight, setMaxHeight] = useState(4000)
  const [stripExif, setStripExif] = useState(true)
  const [generateVariants, setGenerateVariants] = useState(true)
  // Delivery & security settings
  const [customDomain, setCustomDomain] = useState('')
  const [allowedOriginsText, setAllowedOriginsText] = useState('')
  const [enforceOriginAllowlist, setEnforceOriginAllowlist] = useState(false)
  const [requireSignedUrls, setRequireSignedUrls] = useState(false)
  const [urlTtlSeconds, setUrlTtlSeconds] = useState(3600)
  const [cacheControlTtlSeconds, setCacheControlTtlSeconds] = useState(31_536_000)
  const [cacheMode, setCacheMode] = useState<'immutable' | 'revalidate'>('immutable')
  // Storage & lifecycle settings
  const [storageDriver, setStorageDriver] = useState<DvxStorageDriver>('DVX_OBJECT_STORE')
  const [objectStoreEndpoint, setObjectStoreEndpoint] = useState('')
  const [objectStoreBucket, setObjectStoreBucket] = useState('')
  const [objectStoreRegion, setObjectStoreRegion] = useState('')
  const [objectStoreAccessKey, setObjectStoreAccessKey] = useState('')
  const [objectStoreSecretKey, setObjectStoreSecretKey] = useState('')
  const [retentionDays, setRetentionDays] = useState<string>('')
  const [capacityPolicy, setCapacityPolicy] = useState<'block' | 'prune_oldest'>('block')
  const [alertThresholdPct, setAlertThresholdPct] = useState(80)
  // Webhooks
  const [webhookUrl, setWebhookUrl] = useState('')
  const [webhookSecret, setWebhookSecret] = useState('')
  const [webhookEvents, setWebhookEvents] = useState<WebhookEventType[]>([
    'image.uploaded',
    'image.deleted',
    'storage.threshold_reached',
  ])
  // Governance
  const [profileName, setProfileName] = useState('')
  const [profileColor, setProfileColor] = useState('#d8dedb')
  const [purgeConfirmInput, setPurgeConfirmInput] = useState('')
  const [deleteOrgConfirmInput, setDeleteOrgConfirmInput] = useState('')

  const syncSettingsFromPayload = useCallback((result: DashboardPayload) => {
    if (result.organization) {
      setActiveOrgId(result.organization.id)
      try {
        window.localStorage.setItem(ACTIVE_ORG_STORAGE_KEY, result.organization.id)
      } catch {
        // Ignore storage errors
      }
      setProfileName(result.organization.name)
      setProfileColor(result.organization.color || '#d8dedb')
    }
    if (result.settings) {
      const s = result.settings
      setFilenameStrategy(s.filename_strategy ?? 'title')
      setMaxUploadBytes(typeof s.max_upload_bytes === 'number' ? s.max_upload_bytes : 10 * 1024 * 1024)
      setStorageLimitBytes(typeof s.storage_limit_bytes === 'number' ? s.storage_limit_bytes : 5 * 1024 ** 3)
      setMonthlyWriteOpsLimit(typeof s.monthly_write_ops_limit === 'number' ? s.monthly_write_ops_limit : 1_000_000)
      setMonthlyReadOpsLimit(typeof s.monthly_read_ops_limit === 'number' ? s.monthly_read_ops_limit : 10_000_000)
      setMonthlySpendCapUsd(typeof s.monthly_spend_cap_usd === 'number' ? s.monthly_spend_cap_usd : 25)
      setAllowedExtensions(Array.isArray(s.allowed_extensions) && s.allowed_extensions.length > 0 ? s.allowed_extensions : ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif'])
      setAutoConvertFormat(s.auto_convert_format ?? 'webp')
      setCompressionQuality(typeof s.compression_quality === 'number' ? s.compression_quality : 82)
      setLossless(typeof s.lossless === 'boolean' ? s.lossless : false)
      setMaxWidth(typeof s.max_width === 'number' ? s.max_width : 4000)
      setMaxHeight(typeof s.max_height === 'number' ? s.max_height : 4000)
      setStripExif(typeof s.strip_exif === 'boolean' ? s.strip_exif : true)
      setGenerateVariants(typeof s.generate_variants === 'boolean' ? s.generate_variants : true)
      setCustomDomain(s.custom_domain ?? '')
      setAllowedOriginsText((s.allowed_origins ?? []).join('\n'))
      setEnforceOriginAllowlist(typeof s.enforce_origin_allowlist === 'boolean' ? s.enforce_origin_allowlist : false)
      setRequireSignedUrls(typeof s.require_signed_urls === 'boolean' ? s.require_signed_urls : false)
      setUrlTtlSeconds(typeof s.url_ttl_seconds === 'number' ? s.url_ttl_seconds : 3600)
      setCacheControlTtlSeconds(typeof s.cache_control_ttl_seconds === 'number' ? s.cache_control_ttl_seconds : 31_536_000)
      setCacheMode(s.cache_mode === 'revalidate' ? 'revalidate' : 'immutable')
      setStorageDriver(s.storage_driver ?? 'DVX_OBJECT_STORE')
      setObjectStoreEndpoint(s.object_store_endpoint ?? '')
      setObjectStoreBucket(s.object_store_bucket ?? '')
      setObjectStoreRegion(s.object_store_region ?? '')
      setObjectStoreAccessKey('')
      setObjectStoreSecretKey('')
      setRetentionDays(s.retention_days ? String(s.retention_days) : '')
      setCapacityPolicy(s.capacity_policy ?? 'block')
      setAlertThresholdPct(typeof s.alert_threshold_pct === 'number' ? s.alert_threshold_pct : 80)
      setWebhookUrl(s.webhook_url ?? '')
      setWebhookSecret('')
      setWebhookEvents(s.webhook_events ?? [])
    }
  }, [])

  const loadDashboard = useCallback(
    async (organizationId?: string) => {
      const query = organizationId ? `?organization_id=${encodeURIComponent(organizationId)}` : ''
      const result = await apiRequest<DashboardPayload>(`/dashboard${query}`)
      setDashboard(result)
      syncSettingsFromPayload(result)
      if (!result.organization && organizationId) {
        setActiveOrgId(organizationId)
      }
      if (result.one_time_key) setOneTimeKey(result.one_time_key)
    },
    [syncSettingsFromPayload],
  )

  useEffect(() => {
    let active = true
    const initialRoute = routeState(window.location.pathname)
    setActiveView(initialRoute.view)
    let savedOrgId = ''
    try {
      savedOrgId = window.localStorage.getItem(ACTIVE_ORG_STORAGE_KEY) || ''
    } catch {
      savedOrgId = ''
    }
    const initialOrgId = initialRoute.orgId || savedOrgId
    void apiRequest<DashboardPayload>(
      `/dashboard${initialOrgId ? `?organization_id=${encodeURIComponent(initialOrgId)}` : ''}`,
    )
      .then((result) => {
        if (!active) return
        setDashboard(result)
        syncSettingsFromPayload(result)
        if (result.one_time_key) setOneTimeKey(result.one_time_key)
        setLoading(false)
      })
      .catch((loadError: unknown) => {
        if (!active) return
        if (initialOrgId && !initialRoute.orgId) {
          try {
            window.localStorage.removeItem(ACTIVE_ORG_STORAGE_KEY)
          } catch {
            // Ignore
          }
          void apiRequest<DashboardPayload>('/dashboard')
            .then((fallbackResult) => {
              if (!active) return
              setDashboard(fallbackResult)
              syncSettingsFromPayload(fallbackResult)
              setLoading(false)
            })
            .catch((fallbackErr: unknown) => {
              if (active) {
                setError(fallbackErr instanceof Error ? fallbackErr.message : 'Unable to load workspace data.')
                setLoading(false)
              }
            })
          return
        }
        setError(loadError instanceof Error ? loadError.message : 'Unable to load workspace data.')
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [syncSettingsFromPayload])

  useEffect(() => {
    const onPopState = () => {
      const next = routeState(window.location.pathname)
      setActiveView(next.view)
      if (next.orgId) {
        setActiveOrgId(next.orgId)
        void loadDashboard(next.orgId).catch((loadError: unknown) => {
          setToast(loadError instanceof Error ? loadError.message : 'Unable to load this organization.')
        })
      }
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [loadDashboard])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3500)
    return () => window.clearTimeout(timer)
  }, [toast])

  const organizationList = dashboard?.organizations ?? []
  const activeOrganization = activeOrgId
    ? organizationList.find((organization) => organization.id === activeOrgId) ??
      (dashboard?.organization?.id === activeOrgId ? dashboard.organization : null)
    : dashboard?.organization ?? null
  const activeImages = dashboard?.images ?? []
  const activeKeys = dashboard?.api_keys ?? []
  const filteredImages = useMemo(() => {
    const term = searchTerm.trim().toLowerCase()
    if (!term) return activeImages
    return activeImages.filter((image) =>
      `${image.filename} ${image.title ?? ''} ${image.id}`.toLowerCase().includes(term),
    )
  }, [activeImages, searchTerm])

  const refresh = async (organizationId = activeOrgId) => {
    try {
      await loadDashboard(organizationId || undefined)
      setError('')
    } catch (loadError) {
      setToast(loadError instanceof Error ? loadError.message : 'Unable to refresh workspace data.')
    }
  }

  const navigate = (view: View, organizationId = activeOrgId) => {
    setActiveView(view)
    if (view === 'org-detail' && organizationId) {
      if (organizationId !== activeOrgId) setOneTimeKey('')
      setActiveOrgId(organizationId)
      void loadDashboard(organizationId).catch((loadError: unknown) => {
        setToast(loadError instanceof Error ? loadError.message : 'Unable to load this organization.')
      })
    }
    const path = view === 'overview' ? '/' : view === 'org-detail' ? `/organizations/${organizationId}` : `/${view}`
    window.history.pushState({}, '', path)
  }

  const selectOrganization = (organizationId: string) => {
    if (organizationId !== activeOrgId) {
      setOneTimeKey('')
      setSearchTerm('')
      setConfirmDeleteImageId(null)
      setConfirmRevokeKeyId(null)
      setPreviewImage(null)
    }
    setActiveOrgId(organizationId)
    try {
      window.localStorage.setItem(ACTIVE_ORG_STORAGE_KEY, organizationId)
    } catch {
      // Ignore storage errors
    }
    void loadDashboard(organizationId).catch((loadError: unknown) => {
      setToast(loadError instanceof Error ? loadError.message : 'Unable to load this organization.')
    })
    if (activeView === 'org-detail') {
      window.history.pushState({}, '', `/organizations/${organizationId}`)
    } else if (activeView === 'organizations') {
      setActiveView('overview')
      window.history.pushState({}, '', '/')
    }
  }

  const logout = async () => {
    if (signingOut) return
    setSigningOut(true)
    try {
      const result = await apiRequest<{ ok?: boolean; message?: string }>('/auth/sign-out', { method: 'POST' })
      const userLabel = dashboard?.user?.name || dashboard?.user?.email
      const customMessage =
        result?.message ||
        (userLabel
          ? `Signed out of ${userLabel}'s Denivapx workspace. Your session has been closed securely.`
          : 'You have been signed out of Denivapx. Your workspace session has been closed securely.')
      try {
        window.sessionStorage.setItem('dvx_auth_notice', customMessage)
      } catch {
        // Ignore storage errors
      }
      setSignOutConfirmOpen(false)
      setToast(customMessage)
      window.setTimeout(() => {
        window.location.assign('/auth/sign-in?signed_out=1')
      }, 650)
    } catch (signOutError) {
      setSigningOut(false)
      setSignOutConfirmOpen(false)
      setToast(signOutError instanceof Error ? signOutError.message : 'Unable to sign out.')
    }
  }

  const copyText = async (value: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setToast(successMessage)
    } catch {
      setToast('Clipboard access is unavailable in this browser.')
    }
  }

  const openUpload = () => {
    if (!activeOrganization) {
      setToast('Select an organization before uploading images.')
      return
    }
    setSelectedFiles([])
    setUploadTitle('')
    setUploadDescription('')
    setUploadOpen(true)
  }

  const handleFiles = (files?: FileList | File[]) => {
    if (!files) return
    const candidates = Array.from(files)
    const invalid = candidates.find(
      (file) => !allowedExtensions.includes(file.name.split('.').pop()?.toLowerCase() ?? ''),
    )
    if (invalid) {
      setToast(`Accepted formats: ${allowedExtensions.map((extension) => extension?.toUpperCase()).join(', ')}.`)
      return
    }
    const oversized = candidates.find((file) => file.size > maxUploadBytes)
    if (oversized) {
      setToast(`${oversized.name} exceeds the ${formatBytes(maxUploadBytes)} upload limit.`)
      return
    }
    setSelectedFiles(candidates)
    if (!uploadTitle && candidates[0]) {
      setUploadTitle(candidates[0].name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' '))
    }
  }

  const convertFileToWebpIfDefault = async (file: File): Promise<File> => {
    const effectiveFormat = autoConvertFormat || 'webp'
    if (effectiveFormat !== 'webp') return file
    const lowerName = file.name.toLowerCase()
    if (file.type === 'image/webp' && lowerName.endsWith('.webp')) return file
    if (file.type === 'image/gif' || lowerName.endsWith('.gif')) return file

    try {
      const bitmap = await createImageBitmap(file)
      const scale = Math.min(
        1,
        maxWidth > 0 ? maxWidth / bitmap.width : 1,
        maxHeight > 0 ? maxHeight / bitmap.height : 1,
      )
      const targetW = Math.max(1, Math.round(bitmap.width * scale))
      const targetH = Math.max(1, Math.round(bitmap.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = targetW
      canvas.height = targetH
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        bitmap.close()
        return file
      }
      ctx.drawImage(bitmap, 0, 0, targetW, targetH)
      bitmap.close()
      const webpBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/webp', lossless ? 1 : Math.min(1, Math.max(0.1, compressionQuality / 100))),
      )
      if (!webpBlob || webpBlob.type !== 'image/webp') return file
      const dot = file.name.lastIndexOf('.')
      const stem = dot > 0 ? file.name.slice(0, dot) : file.name
      return new File([webpBlob], `${stem}.webp`, { type: 'image/webp', lastModified: Date.now() })
    } catch {
      return file
    }
  }

  const submitUpload = async () => {
    if (!activeOrganization || selectedFiles.length === 0) {
      setToast('Select at least one image to upload.')
      return
    }
    setSaving(true)
    try {
      const preparedFiles = await Promise.all(selectedFiles.map((file) => convertFileToWebpIfDefault(file)))
      const formData = new FormData()
      preparedFiles.forEach((file) => formData.append('files', file))
      formData.append('organization_id', activeOrganization.id)
      if (uploadTitle) formData.append('title', uploadTitle)
      if (uploadDescription) formData.append('description', uploadDescription)

      await apiRequest<ImageRecord[]>('/dashboard/images', { method: 'POST', body: formData })
      setUploadOpen(false)
      const savedFormat = (autoConvertFormat || 'webp')?.toUpperCase()
      setToast(
        `${selectedFiles.length} image${selectedFiles.length === 1 ? '' : 's'} converted & saved as .${savedFormat?.toLowerCase() ?? 'webp'}.`,
      )
      await loadDashboard(activeOrganization.id)
    } catch (uploadError) {
      setToast(uploadError instanceof Error ? uploadError.message : 'Upload failed.')
    } finally {
      setSaving(false)
    }
  }

  const createApiKey = async () => {
    if (!activeOrganization) {
      setToast('Select an organization before creating an API key.')
      return
    }
    try {
      const result = await apiRequest<{ token: string }>('/dashboard/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organization_id: activeOrganization.id }),
      })
      setOneTimeKey(result.token)
      setShowToken(true)
      await loadDashboard(activeOrganization.id)
      setToast('API key created. Copy it now; it will not be shown again.')
    } catch (keyError) {
      setToast(keyError instanceof Error ? keyError.message : 'Unable to create API key.')
    }
  }

  const revokeApiKey = async (key: ApiKey) => {
    if (!activeOrganization) return
    if (confirmRevokeKeyId !== key.id) {
      setConfirmRevokeKeyId(key.id)
      return
    }
    setConfirmRevokeKeyId(null)
    try {
      await apiRequest(
        `/dashboard/api-keys/${encodeURIComponent(key.id)}?organization_id=${encodeURIComponent(activeOrganization.id)}`,
        { method: 'DELETE' },
      )
      await loadDashboard(activeOrganization.id)
      setToast('API key revoked.')
    } catch (keyError) {
      setToast(keyError instanceof Error ? keyError.message : 'Unable to revoke API key.')
    }
  }

  const createOrganization = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedName = newOrganizationName.trim()
    if (!trimmedName) {
      setToast('Enter an organization name.')
      return
    }
    setSaving(true)
    try {
      const created = await apiRequest<Organization & { one_time_key: string }>('/dashboard/organizations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmedName }),
      })
      setOrganizationModalOpen(false)
      setNewOrganizationName('')
      setSearchTerm('')
      setConfirmDeleteImageId(null)
      setConfirmRevokeKeyId(null)
      setPreviewImage(null)
      setActiveOrgId(created.id)
      try {
        window.localStorage.setItem(ACTIVE_ORG_STORAGE_KEY, created.id)
      } catch {
        // Ignore storage errors
      }
      setOneTimeKey(created.one_time_key)
      setShowToken(true)
      setActiveView('org-detail')
      window.history.pushState({}, '', `/organizations/${created.id}`)
      await loadDashboard(created.id)
      setToast('Organization created with an initial API key. Copy it now.')
    } catch (createError) {
      setToast(createError instanceof Error ? createError.message : 'Unable to create organization.')
    } finally {
      setSaving(false)
    }
  }

  const deleteImage = async (image: ImageRecord) => {
    if (!activeOrganization) return
    if (confirmDeleteImageId !== image.id) {
      setConfirmDeleteImageId(image.id)
      return
    }
    setConfirmDeleteImageId(null)
    try {
      await apiRequest(
        `/dashboard/images/${encodeURIComponent(image.id)}?organization_id=${encodeURIComponent(activeOrganization.id)}`,
        { method: 'DELETE' },
      )
      await loadDashboard(activeOrganization.id)
      setToast('Image deleted.')
    } catch (deleteError) {
      setToast(deleteError instanceof Error ? deleteError.message : 'Unable to delete image.')
    }
  }

  const settingsDirty = useMemo(() => {
    const s = dashboard?.settings
    if (!s) return false
    const currentOrigins = allowedOriginsText
      .split(/[\n,]+/)
      .map((item) => item.trim().replace(/\/+$/, ''))
      .filter(Boolean)
      .join('\n')
    const savedOrigins = (s.allowed_origins ?? []).join('\n')
    return (
      filenameStrategy !== (s.filename_strategy ?? 'title') ||
      maxUploadBytes !== (typeof s.max_upload_bytes === 'number' ? s.max_upload_bytes : 10 * 1024 * 1024) ||
      storageLimitBytes !== (typeof s.storage_limit_bytes === 'number' ? s.storage_limit_bytes : 5 * 1024 ** 3) ||
      monthlyWriteOpsLimit !== (typeof s.monthly_write_ops_limit === 'number' ? s.monthly_write_ops_limit : 1_000_000) ||
      monthlyReadOpsLimit !== (typeof s.monthly_read_ops_limit === 'number' ? s.monthly_read_ops_limit : 10_000_000) ||
      monthlySpendCapUsd !== (typeof s.monthly_spend_cap_usd === 'number' ? s.monthly_spend_cap_usd : 25) ||
      autoConvertFormat !== (s.auto_convert_format ?? 'webp') ||
      compressionQuality !== (typeof s.compression_quality === 'number' ? s.compression_quality : 82) ||
      lossless !== (typeof s.lossless === 'boolean' ? s.lossless : false) ||
      maxWidth !== (typeof s.max_width === 'number' ? s.max_width : 4000) ||
      maxHeight !== (typeof s.max_height === 'number' ? s.max_height : 4000) ||
      stripExif !== (typeof s.strip_exif === 'boolean' ? s.strip_exif : true) ||
      generateVariants !== (typeof s.generate_variants === 'boolean' ? s.generate_variants : true) ||
      customDomain.trim() !== (s.custom_domain ?? '') ||
      currentOrigins !== savedOrigins ||
      enforceOriginAllowlist !== (typeof s.enforce_origin_allowlist === 'boolean' ? s.enforce_origin_allowlist : false) ||
      requireSignedUrls !== (typeof s.require_signed_urls === 'boolean' ? s.require_signed_urls : false) ||
      urlTtlSeconds !== (typeof s.url_ttl_seconds === 'number' ? s.url_ttl_seconds : 3600) ||
      cacheControlTtlSeconds !== (typeof s.cache_control_ttl_seconds === 'number' ? s.cache_control_ttl_seconds : 31_536_000) ||
      cacheMode !== (s.cache_mode === 'revalidate' ? 'revalidate' : 'immutable') ||
      storageDriver !== (s.storage_driver ?? 'DVX_OBJECT_STORE') ||
      objectStoreEndpoint.trim() !== (s.object_store_endpoint ?? '') ||
      objectStoreBucket.trim() !== (s.object_store_bucket ?? '') ||
      objectStoreRegion.trim() !== (s.object_store_region ?? '') ||
      Boolean(objectStoreAccessKey.trim()) ||
      Boolean(objectStoreSecretKey.trim()) ||
      (retentionDays ? Number(retentionDays) : null) !== (s.retention_days ?? null) ||
      capacityPolicy !== (s.capacity_policy ?? 'block') ||
      alertThresholdPct !== (typeof s.alert_threshold_pct === 'number' ? s.alert_threshold_pct : 80) ||
      webhookUrl.trim() !== (s.webhook_url ?? '') ||
      Boolean(webhookSecret.trim()) ||
      JSON.stringify([...webhookEvents].sort()) !== JSON.stringify([...(s.webhook_events ?? [])].sort())
    )
  }, [
    dashboard?.settings,
    filenameStrategy,
    maxUploadBytes,
    storageLimitBytes,
    monthlyWriteOpsLimit,
    monthlyReadOpsLimit,
    monthlySpendCapUsd,
    autoConvertFormat,
    compressionQuality,
    lossless,
    maxWidth,
    maxHeight,
    stripExif,
    generateVariants,
    customDomain,
    allowedOriginsText,
    enforceOriginAllowlist,
    requireSignedUrls,
    urlTtlSeconds,
    cacheControlTtlSeconds,
    cacheMode,
    storageDriver,
    objectStoreEndpoint,
    objectStoreBucket,
    objectStoreRegion,
    objectStoreAccessKey,
    objectStoreSecretKey,
    retentionDays,
    capacityPolicy,
    alertThresholdPct,
    webhookUrl,
    webhookSecret,
    webhookEvents,
  ])

  const buildSettingsRequestBody = () => {
    const allowedOrigins = allowedOriginsText
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean)

    const clampedWidth = Math.min(8192, Math.max(64, Number.isFinite(maxWidth) && maxWidth > 0 ? Math.round(maxWidth) : 4000))
    const clampedHeight = Math.min(8192, Math.max(64, Number.isFinite(maxHeight) && maxHeight > 0 ? Math.round(maxHeight) : 4000))
    const clampedQuality = Math.min(100, Math.max(1, Number.isFinite(compressionQuality) && compressionQuality > 0 ? Math.round(compressionQuality) : 82))

    return {
      clampedWidth,
      clampedHeight,
      clampedQuality,
      payload: {
        organization_id: activeOrganization?.id,
        filename_strategy: filenameStrategy,
        max_upload_bytes: maxUploadBytes,
        storage_limit_bytes: storageLimitBytes,
        monthly_write_ops_limit: monthlyWriteOpsLimit,
        monthly_read_ops_limit: monthlyReadOpsLimit,
        monthly_spend_cap_usd: monthlySpendCapUsd,
        auto_convert_format: autoConvertFormat,
        compression_quality: clampedQuality,
        lossless,
        max_width: clampedWidth,
        max_height: clampedHeight,
        strip_exif: stripExif,
        generate_variants: generateVariants,
        custom_domain: customDomain.trim() || null,
        allowed_origins: allowedOrigins,
        enforce_origin_allowlist: enforceOriginAllowlist,
        require_signed_urls: requireSignedUrls,
        url_ttl_seconds: urlTtlSeconds,
        cache_control_ttl_seconds: cacheControlTtlSeconds,
        cache_mode: cacheMode,
        storage_driver: storageDriver,
        object_store_endpoint: objectStoreEndpoint.trim() || null,
        object_store_bucket: objectStoreBucket.trim() || null,
        object_store_region: objectStoreRegion.trim() || null,
        ...(objectStoreAccessKey.trim() ? { object_store_access_key: objectStoreAccessKey.trim() } : {}),
        ...(objectStoreSecretKey.trim() ? { object_store_secret_key: objectStoreSecretKey.trim() } : {}),
        retention_days: retentionDays ? Number(retentionDays) : null,
        capacity_policy: capacityPolicy,
        alert_threshold_pct: alertThresholdPct,
        webhook_url: webhookUrl.trim() || null,
        ...(webhookSecret.trim() ? { webhook_secret: webhookSecret.trim() } : {}),
        webhook_events: webhookEvents,
      },
    }
  }

  /** Independent action #1: Persist settings ONLY (never converts existing images). */
  const saveSettingsOnly = async () => {
    if (!activeOrganization || saving || reoptimizing) return
    setSaving(true)
    const { payload } = buildSettingsRequestBody()
    try {
      await apiRequest('/dashboard/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      await loadDashboard(activeOrganization.id)
      setToast(
        `Settings saved · EXIF strip: ${stripExif ? 'On' : 'Off'} · Variants: ${generateVariants ? 'On' : 'Off'}.`,
      )
    } catch (saveError) {
      setToast(saveError instanceof Error ? saveError.message : 'Unable to save settings.')
    } finally {
      setSaving(false)
    }
  }

  /** Independent action #2: Persist unsaved settings (if any) and convert existing images with fresh versioned URLs. */
  const saveAndReoptimizeExisting = async () => {
    if (!activeOrganization || reoptimizing || saving) return
    setReoptimizing(true)
    const { clampedWidth, clampedHeight, clampedQuality, payload } = buildSettingsRequestBody()
    try {
      if (settingsDirty) {
        await apiRequest('/dashboard/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
      }

      const reoptPayload = {
        organization_id: activeOrganization.id,
        auto_convert_format: autoConvertFormat,
        compression_quality: clampedQuality,
        lossless,
        max_width: clampedWidth,
        max_height: clampedHeight,
        strip_exif: stripExif,
        generate_variants: generateVariants,
      }

      const reopt = await apiRequest<{ updated_count: number }>('/dashboard/images/reoptimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reoptPayload),
      })
      await loadDashboard(activeOrganization.id)
      setToast(
        `${settingsDirty ? 'Settings saved and ' : ''}${reopt.updated_count} image${reopt.updated_count === 1 ? '' : 's'} converted to ${(autoConvertFormat || 'webp')?.toUpperCase()} (${lossless ? 'Lossless' : `${clampedQuality}%`}).`,
      )
    } catch (reoptError) {
      await loadDashboard(activeOrganization.id).catch(() => undefined)
      const msg = reoptError instanceof Error ? reoptError.message : 'Unable to convert existing images.'
      setToast(msg.includes('405') || msg.includes('Method Not Allowed')
        ? 'Settings saved, but the remote API server needs the updated /v1/dashboard/images/reoptimize route deployed.'
        : msg)
    } finally {
      setReoptimizing(false)
    }
  }

  const saveOrganizationProfile = async () => {
    if (!activeOrganization) return
    setSaving(true)
    try {
      await apiRequest(`/dashboard/organizations/${encodeURIComponent(activeOrganization.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: profileName, avatar_color: profileColor }),
      })
      await loadDashboard(activeOrganization.id)
      setToast('Organization profile updated.')
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Unable to update organization profile.')
    } finally {
      setSaving(false)
    }
  }

  const purgeWorkspaceImages = async () => {
    if (!activeOrganization) return
    setSaving(true)
    try {
      const res = await apiRequest<{ purged_count: number }>(
        `/dashboard/organizations/${encodeURIComponent(activeOrganization.id)}/purge`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirm: purgeConfirmInput }),
        },
      )
      setPurgeConfirmInput('')
      await loadDashboard(activeOrganization.id)
      setToast(`Purged ${res.purged_count} workspace image${res.purged_count === 1 ? '' : 's'}.`)
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Unable to purge workspace images.')
    } finally {
      setSaving(false)
    }
  }

  const deleteWorkspaceOrganization = async () => {
    if (!activeOrganization) return
    setSaving(true)
    try {
      await apiRequest(`/dashboard/organizations/${encodeURIComponent(activeOrganization.id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm_name: deleteOrgConfirmInput }),
      })
      setDeleteOrgConfirmInput('')
      setActiveOrgId('')
      try {
        window.localStorage.removeItem(ACTIVE_ORG_STORAGE_KEY)
      } catch {
        // Ignore storage errors
      }
      await loadDashboard()
      navigate('organizations')
      setToast('Workspace deleted.')
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Unable to delete workspace.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <LoadingState message="Loading live workspace data" />
  if (error || !dashboard) {
    return (
      <ErrorState
        message={error || 'Workspace data is unavailable.'}
        retry={() => {
          setLoading(true)
          setError('')
          void refresh().finally(() => setLoading(false))
        }}
      />
    )
  }

  const metrics = dashboard.metrics
  const canManageWorkspace = Boolean(activeOrganization)

  return (
    <div className="app-shell">
      <Sidebar
        activeView={activeView}
        navigate={navigate}
        role={user.role}
        email={user.email}
        organizationName={activeOrganization?.name ?? 'Select organization'}
        activeOrganizationId={activeOrganization?.id ?? ''}
        organizations={organizationList}
        onSelectOrganization={selectOrganization}
        onCreateOrganization={() => setOrganizationModalOpen(true)}
        provider={dashboard.storage_provider}
        storageUsed={metrics.storage_bytes}
        storageLimit={activeOrganization?.storage_limit_bytes ?? 0}
        logout={() => setSignOutConfirmOpen(true)}
        openOrganizations={() => navigate('organizations')}
      />
      <div className="main-shell">
        <PageWatermark />
        <header className="topbar">
          <div className="breadcrumbs">
            <span className="breadcrumb-muted">{activeOrganization?.name ?? 'Denivapx'}</span>
            <span className="breadcrumb-slash">/</span>
            <span>{activeView === 'org-detail' ? activeOrganization?.name : viewTitles[activeView]}</span>
          </div>
          <div className="topbar-actions">
            <div className="status-indicator">
              <span className="status-dot" /> Connected to live API
            </div>
            <button
              className="icon-button"
              aria-label="Refresh workspace data"
              onClick={() => void refresh()}
            >
              <Activity size={16} />
            </button>
            <button className="button button-accent" onClick={openUpload} disabled={!canManageWorkspace}>
              <Upload size={16} /> Upload image
            </button>
          </div>
        </header>

        <main className="content">
          {activeView === 'overview' && (
            <OverviewPage
              organization={activeOrganization}
              metrics={metrics}
              metering={dashboard.metering ?? null}
              rateCard={dashboard.rate_card}
              alertThresholdPct={dashboard.settings?.alert_threshold_pct ?? 80}
              images={activeImages}
              requests={dashboard.recent_requests}
              navigate={navigate}
              openUpload={openUpload}
              onSelectOrganization={(id) => navigate('org-detail', id)}
              onPreviewImage={(image) => setPreviewImage(image)}
              isAdmin={user.role === 'admin'}
              organizations={organizationList}
            />
          )}
          {activeView === 'images' && (
            <ImagesPage
              images={filteredImages}
              searchTerm={searchTerm}
              setSearchTerm={setSearchTerm}
              openUpload={openUpload}
              onPreviewImage={(image) => setPreviewImage(image)}
              deleteImage={(image) => void deleteImage(image)}
              confirmDeleteImageId={confirmDeleteImageId}
              cancelDelete={() => setConfirmDeleteImageId(null)}
              copyText={copyText}
            />
          )}
          {activeView === 'organizations' && (
            <OrganizationsPage
              organizations={organizationList}
              openOrganization={(id) => navigate('org-detail', id)}
              createOrganization={() => setOrganizationModalOpen(true)}
              isAdmin={user.role === 'admin'}
            />
          )}
          {oneTimeKey && activeView !== 'org-detail' && activeView !== 'api-access' && (
            <OneTimeKey
              token={oneTimeKey}
              show={showToken}
              setShow={setShowToken}
              copyText={copyText}
              clear={() => setOneTimeKey('')}
            />
          )}
          {activeView === 'org-detail' && activeOrganization && (
            <OrganizationDetailPage
              organization={activeOrganization}
              images={activeImages}
              apiKeys={activeKeys}
              oneTimeKey={oneTimeKey}
              showToken={showToken}
              setShowToken={setShowToken}
              openUpload={openUpload}
              onPreviewImage={(image) => setPreviewImage(image)}
              copyText={copyText}
              clearOneTimeKey={() => setOneTimeKey('')}
              revokeApiKey={(key) => void revokeApiKey(key)}
              confirmRevokeKeyId={confirmRevokeKeyId}
              cancelRevoke={() => setConfirmRevokeKeyId(null)}
              createApiKey={() => void createApiKey()}
              back={() => navigate('organizations')}
            />
          )}
          {activeView === 'api-access' && (
            <ApiAccessPage
              organization={activeOrganization}
              apiKeys={activeKeys}
              oneTimeKey={oneTimeKey}
              showToken={showToken}
              setShowToken={setShowToken}
              createApiKey={() => void createApiKey()}
              revokeApiKey={(key) => void revokeApiKey(key)}
              confirmRevokeKeyId={confirmRevokeKeyId}
              cancelRevoke={() => setConfirmRevokeKeyId(null)}
              copyText={copyText}
              requests={dashboard.recent_requests}
              clearOneTimeKey={() => setOneTimeKey('')}
              autoConvertFormat={dashboard.settings?.auto_convert_format ?? autoConvertFormat ?? 'webp'}
              customDomain={dashboard.settings?.custom_domain ?? (customDomain || null)}
              effectiveCdnBaseUrl={dashboard.settings?.effective_cdn_base_url ?? null}
              cdnSource={dashboard.settings?.cdn_source ?? 'origin_fallback'}
              hasEdgeTelemetrySecret={dashboard.settings?.has_edge_telemetry_secret ?? false}
              cdnCacheMode={dashboard.settings?.cdn_cache_mode ?? 'origin_direct'}
              openDeliverySettings={() => {
                setActiveSettingsTab('delivery')
                navigate('settings')
              }}
            />
          )}
          {activeView === 'settings' && activeOrganization && (
            <SettingsPage
              organization={activeOrganization}
              activeTab={activeSettingsTab}
              setActiveTab={setActiveSettingsTab}
              filenameStrategy={filenameStrategy}
              setFilenameStrategy={setFilenameStrategy}
              maxUploadBytes={maxUploadBytes}
              setMaxUploadBytes={setMaxUploadBytes}
              storageLimitBytes={storageLimitBytes}
              setStorageLimitBytes={setStorageLimitBytes}
              monthlyWriteOpsLimit={monthlyWriteOpsLimit}
              setMonthlyWriteOpsLimit={setMonthlyWriteOpsLimit}
              monthlyReadOpsLimit={monthlyReadOpsLimit}
              setMonthlyReadOpsLimit={setMonthlyReadOpsLimit}
              monthlySpendCapUsd={monthlySpendCapUsd}
              setMonthlySpendCapUsd={setMonthlySpendCapUsd}
              usedBytes={metrics.storage_bytes}
              allowedExtensions={allowedExtensions}
              autoConvertFormat={autoConvertFormat}
              setAutoConvertFormat={setAutoConvertFormat}
              compressionQuality={compressionQuality}
              setCompressionQuality={setCompressionQuality}
              lossless={lossless}
              setLossless={setLossless}
              maxWidth={maxWidth}
              setMaxWidth={setMaxWidth}
              maxHeight={maxHeight}
              setMaxHeight={setMaxHeight}
              stripExif={stripExif}
              setStripExif={setStripExif}
              generateVariants={generateVariants}
              setGenerateVariants={setGenerateVariants}
              customDomain={customDomain}
              setCustomDomain={setCustomDomain}
              allowedOriginsText={allowedOriginsText}
              setAllowedOriginsText={setAllowedOriginsText}
              enforceOriginAllowlist={enforceOriginAllowlist}
              setEnforceOriginAllowlist={setEnforceOriginAllowlist}
              requireSignedUrls={requireSignedUrls}
              setRequireSignedUrls={setRequireSignedUrls}
              urlTtlSeconds={urlTtlSeconds}
              setUrlTtlSeconds={setUrlTtlSeconds}
              cacheControlTtlSeconds={cacheControlTtlSeconds}
              setCacheControlTtlSeconds={setCacheControlTtlSeconds}
              cacheMode={cacheMode}
              setCacheMode={setCacheMode}
              effectiveCacheControl={dashboard.settings?.effective_cache_control}
              effectiveCdnBaseUrl={dashboard.settings?.effective_cdn_base_url ?? null}
              cdnEnvConfigured={dashboard.settings?.cdn_env_configured ?? false}
              cdnSource={dashboard.settings?.cdn_source ?? 'origin_fallback'}
              hasEdgeTelemetrySecret={dashboard.settings?.has_edge_telemetry_secret ?? false}
              copyText={copyText}
              storageDriver={storageDriver}
              setStorageDriver={setStorageDriver}
              objectStoreEndpoint={objectStoreEndpoint}
              setObjectStoreEndpoint={setObjectStoreEndpoint}
              objectStoreBucket={objectStoreBucket}
              setObjectStoreBucket={setObjectStoreBucket}
              objectStoreRegion={objectStoreRegion}
              setObjectStoreRegion={setObjectStoreRegion}
              objectStoreAccessKey={objectStoreAccessKey}
              setObjectStoreAccessKey={setObjectStoreAccessKey}
              objectStoreSecretKey={objectStoreSecretKey}
              setObjectStoreSecretKey={setObjectStoreSecretKey}
              hasObjectStoreCredentials={dashboard.settings?.has_object_store_credentials ?? false}
              retentionDays={retentionDays}
              setRetentionDays={setRetentionDays}
              capacityPolicy={capacityPolicy}
              setCapacityPolicy={setCapacityPolicy}
              alertThresholdPct={alertThresholdPct}
              setAlertThresholdPct={setAlertThresholdPct}
              webhookUrl={webhookUrl}
              setWebhookUrl={setWebhookUrl}
              webhookSecret={webhookSecret}
              setWebhookSecret={setWebhookSecret}
              hasWebhookSecret={dashboard.settings?.has_webhook_secret ?? false}
              webhookEvents={webhookEvents}
              setWebhookEvents={setWebhookEvents}
              webhookDeliveries={dashboard.webhook_deliveries ?? []}
              auditLogs={dashboard.audit_logs ?? []}
              profileName={profileName}
              setProfileName={setProfileName}
              profileColor={profileColor}
              setProfileColor={setProfileColor}
              saveProfile={() => void saveOrganizationProfile()}
              purgeConfirmInput={purgeConfirmInput}
              setPurgeConfirmInput={setPurgeConfirmInput}
              purgeImages={() => void purgeWorkspaceImages()}
              deleteOrgConfirmInput={deleteOrgConfirmInput}
              setDeleteOrgConfirmInput={setDeleteOrgConfirmInput}
              deleteOrganization={() => void deleteWorkspaceOrganization()}
              saving={saving}
              reoptimizing={reoptimizing}
              settingsDirty={settingsDirty}
              imageCount={activeImages.length}
              saveSettings={() => void saveSettingsOnly()}
              saveAndReoptimize={() => void saveAndReoptimizeExisting()}
            />
          )}
          {activeView !== 'organizations' && !activeOrganization && (
            <section className="panel empty-org-state">
              <div className="empty-state-icon">
                <Building2 size={20} />
              </div>
              <strong>No organization selected</strong>
              <span>Create a workspace to manage its live data.</span>
              <button className="button button-dark" onClick={() => setOrganizationModalOpen(true)}>
                <Plus size={14} /> Create organization
              </button>
            </section>
          )}
        </main>
      </div>

      {previewImage && (
        <ImagePreviewModal
          image={previewImage}
          close={() => setPreviewImage(null)}
          copyText={copyText}
          onDelete={async (img) => {
            if (!activeOrganization) return
            try {
              await apiRequest(
                `/dashboard/images/${encodeURIComponent(img.id)}?organization_id=${encodeURIComponent(activeOrganization.id)}`,
                { method: 'DELETE' },
              )
              setPreviewImage(null)
              setConfirmDeleteImageId(null)
              await loadDashboard(activeOrganization.id)
              setToast('Image deleted.')
            } catch (deleteError) {
              setToast(deleteError instanceof Error ? deleteError.message : 'Unable to delete image.')
            }
          }}
        />
      )}
      {uploadOpen && (
        <UploadModal
          selectedFiles={selectedFiles}
          uploadTitle={uploadTitle}
          uploadDescription={uploadDescription}
          maxUploadBytes={maxUploadBytes}
          autoConvertFormat={dashboard.settings?.auto_convert_format ?? autoConvertFormat}
          compressionQuality={dashboard.settings?.compression_quality ?? compressionQuality}
          maxWidth={dashboard.settings?.max_width ?? maxWidth}
          maxHeight={dashboard.settings?.max_height ?? maxHeight}
          stripExif={dashboard.settings?.strip_exif ?? stripExif}
          setUploadTitle={setUploadTitle}
          setUploadDescription={setUploadDescription}
          handleFiles={handleFiles}
          submitUpload={() => void submitUpload()}
          close={() => setUploadOpen(false)}
          saving={saving}
          allowedExtensions={allowedExtensions}
        />
      )}
      {organizationModalOpen && (
        <OrganizationModal
          name={newOrganizationName}
          setName={setNewOrganizationName}
          close={() => setOrganizationModalOpen(false)}
          submit={createOrganization}
          saving={saving}
        />
      )}
      {signOutConfirmOpen && (
        <SignOutConfirmModal
          email={user.email}
          close={() => setSignOutConfirmOpen(false)}
          confirm={() => void logout()}
          signingOut={signingOut}
        />
      )}
      {toast && (
        <div className="toast">
          <CheckCircle2 size={17} /> {toast}
        </div>
      )}
    </div>
  )
}

function LoadingState({ message }: { message: string }) {
  return (
    <div className="auth-loading" role="status">
      <div className="auth-loading-mark">
        <span />
        <span />
        <span />
      </div>
      <span>{message}</span>
    </div>
  )
}

function ErrorState({ message, retry }: { message: string; retry: () => void }) {
  return (
    <main className="auth-loading auth-gate-error" role="alert">
      <AlertTriangle size={18} />
      <span>{message}</span>
      <button className="button button-light" onClick={retry}>
        Try again
      </button>
    </main>
  )
}

function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <section className="panel empty-org-state">
      <div className="empty-state-icon">
        <Building2 size={20} />
      </div>
      <strong>{title}</strong>
      <span>{message}</span>
    </section>
  )
}

function Sidebar({
  activeView,
  navigate,
  role,
  email,
  organizationName,
  activeOrganizationId,
  organizations,
  onSelectOrganization,
  onCreateOrganization,
  provider,
  storageUsed,
  storageLimit,
  logout,
  openOrganizations,
}: {
  activeView: View
  navigate: (view: View) => void
  role: 'admin' | 'organization'
  email: string
  organizationName: string
  activeOrganizationId: string
  organizations: Organization[]
  onSelectOrganization: (organizationId: string) => void
  onCreateOrganization: () => void
  provider: string
  storageUsed: number
  storageLimit: number
  logout: () => void
  openOrganizations: () => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const switcherRef = useRef<HTMLDivElement>(null)
  const usedPercent = storageLimit ? Math.min(100, (storageUsed / storageLimit) * 100) : 0

  useEffect(() => {
    if (!menuOpen) return
    const handleOutsideClick = (event: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', handleOutsideClick)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuOpen])

  return (
    <aside className="sidebar">
      <div className="workspace-switcher-wrap" ref={switcherRef}>
        <button
          type="button"
          className={`workspace-switcher ${menuOpen ? 'open' : ''}`}
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-label="Select an organization"
          aria-expanded={menuOpen}
          aria-haspopup="listbox"
        >
          <div className="workspace-avatar">
            {role === 'admin' && !activeOrganizationId ? 'AD' : organizationName?.slice(0, 2)?.toUpperCase() || 'WS'}
          </div>
          <div className="workspace-copy">
            <span className="workspace-label">{role === 'admin' ? 'Platform admin' : 'Your organizations'}</span>
            <strong>{organizationName}</strong>
          </div>
          <ChevronDown size={15} className={menuOpen ? 'chevron-rotated' : ''} />
        </button>
        {menuOpen && (
          <div className="workspace-dropdown" role="listbox" aria-label="Organizations">
            <div className="workspace-dropdown-header">Workspaces ({organizations.length})</div>
            <div className="workspace-dropdown-list">
              {organizations.length ? (
                organizations.map((org) => (
                  <button
                    key={org.id}
                    type="button"
                    role="option"
                    aria-selected={org.id === activeOrganizationId}
                    className={`workspace-option ${org.id === activeOrganizationId ? 'active' : ''}`}
                    onClick={() => {
                      onSelectOrganization(org.id)
                      setMenuOpen(false)
                    }}
                  >
                    <span className="workspace-option-avatar" style={{ background: org.color || '#d8dedb' }}>
                      {org.initials}
                    </span>
                    <span className="workspace-option-copy">
                      <strong>{org.name}</strong>
                      <span>
                        {org.image_count} images · {formatBytes(org.storage_used_bytes)}
                      </span>
                    </span>
                    {org.id === activeOrganizationId && <Check size={13} />}
                  </button>
                ))
              ) : (
                <div className="workspace-option-copy" style={{ padding: '10px 11px' }}>
                  <span>No organizations yet</span>
                </div>
              )}
            </div>
            <div className="workspace-dropdown-actions">
              <button
                type="button"
                className="workspace-dropdown-action"
                onClick={() => {
                  setMenuOpen(false)
                  onCreateOrganization()
                }}
              >
                <Plus size={13} /> Create organization
              </button>
              <button
                type="button"
                className="workspace-dropdown-action"
                onClick={() => {
                  setMenuOpen(false)
                  openOrganizations()
                }}
              >
                <Building2 size={13} /> All organizations
              </button>
            </div>
          </div>
        )}
      </div>
      <div className="sidebar-section-label">Workspace</div>
      <nav className="sidebar-nav" aria-label="Primary navigation">
        {navItems.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={`nav-item ${
              activeView === id || (id === 'organizations' && activeView === 'org-detail') ? 'active' : ''
            }`}
            onClick={() => navigate(id)}
          >
            <span className="nav-item-left">
              <Icon size={17} strokeWidth={1.8} />
              <span>{label}</span>
            </span>
          </button>
        ))}
      </nav>
      <div className="sidebar-section-label sidebar-section-bottom">Storage driver</div>
      <div className="sidebar-system-card">
        <div className="system-card-top">
          <span className="mini-signal" />
          <span>{provider}</span>
          <Check size={14} />
        </div>
        <div className="system-card-value">
          {formatBytes(storageUsed)}
          {storageLimit ? ` / ${formatBytes(storageLimit)}` : ''}
        </div>
        <div className="meter">
          <span style={{ width: `${usedPercent}%` }} />
        </div>
        <div className="system-card-footer">
          <span>
            {storageLimit ? (usedPercent >= 80 ? 'Near limit' : 'Current usage') : 'No workspace selected'}
          </span>
          <span>{storageLimit ? `${usedPercent.toFixed(0)}%` : ''}</span>
        </div>
      </div>
      <button className="sidebar-footer" onClick={logout} title={`Sign out ${email}`}>
        <div className="avatar">
          <UserRound size={14} />
        </div>
        <div className="user-copy">
          <strong>{role === 'admin' ? 'Platform admin' : 'Organization owner'}</strong>
          <span>{email}</span>
        </div>
        <LogOut size={16} />
      </button>
    </aside>
  )
}

function PageIntro({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string
  title: string
  description: string
  actions?: ReactNode
}) {
  return (
    <div className="page-intro">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions && <div className="intro-actions">{actions}</div>}
    </div>
  )
}

function PanelHeading({
  icon: Icon,
  eyebrow,
  title,
  action,
}: {
  icon: typeof Activity
  eyebrow: string
  title: string
  action?: ReactNode
}) {
  return (
    <div className="panel-heading">
      <div className="panel-title">
        <div className="panel-icon">
          <Icon size={15} />
        </div>
        <div>
          <div className="panel-eyebrow">{eyebrow}</div>
          <h2>{title}</h2>
        </div>
      </div>
      {action}
    </div>
  )
}

function PageWatermark() {
  return (
    <div className="page-watermark" aria-hidden="true">
      <div className="milky-orange-backdrop">
        <span className="orange-oval-spot spot-1" />
        <span className="orange-oval-spot spot-2" />
        <span className="orange-oval-spot spot-3" />
      </div>
      <img src="/denivapx-logo.png" alt="" />
    </div>
  )
}

function OverviewPage({
  organization,
  organizations,
  metrics,
  metering,
  rateCard,
  alertThresholdPct,
  images,
  requests,
  navigate,
  openUpload,
  onSelectOrganization,
  onPreviewImage,
  isAdmin,
}: {
  organization: Organization | null
  organizations: Organization[]
  metrics: DashboardPayload['metrics']
  metering: MeteringSummary | null
  rateCard?: RateCard
  alertThresholdPct: number
  images: ImageRecord[]
  requests: RequestRecord[]
  navigate: (view: View) => void
  openUpload: () => void
  onSelectOrganization: (id: string) => void
  onPreviewImage: (image: ImageRecord) => void
  isAdmin: boolean
}) {
  const showThresholdAlert =
    metering !== null && metering.storage_utilization_pct >= alertThresholdPct
  const savedBytes = metrics.storage_saved_bytes ?? 0

  return (
    <>
      <PageIntro
        eyebrow="Live workspace overview"
        title={organization ? organization.name : 'Denivapx control plane'}
        description={
          organization
            ? `Multi-dimensional metering, optimization pipeline, and delivery telemetry for ${organization.name}.`
            : 'Current account and storage data from the Denivapx API.'
        }
        actions={
          <>
            <button className="button button-accent" onClick={openUpload} disabled={!organization}>
              <Upload size={16} /> Upload image
            </button>
            <button className="button button-light" onClick={() => navigate('settings')}>
              <Settings2 size={16} /> Control plane
            </button>
          </>
        }
      />
      {showThresholdAlert && metering && (
        <div className="alert-banner" role="alert">
          <div className="alert-banner-left">
            <AlertTriangle size={16} />
            <span>
              Storage capacity is at {metering.storage_utilization_pct.toFixed(1)}% (threshold {alertThresholdPct}%).
              Review retention or capacity policy.
            </span>
          </div>
          <button className="button button-light" onClick={() => navigate('settings')}>
            Adjust quota
          </button>
        </div>
      )}
      <div className="stats-grid">
        <StatCard
          label="Storage used"
          value={formatBytes(metrics.storage_bytes)}
          accent
          detail={
            organization
              ? `Allocated ${formatBytes(organization.storage_limit_bytes)} · ${
                  metering ? `${metering.storage_utilization_pct.toFixed(1)}%` : '0%'
                }`
              : 'across workspaces'
          }
          icon={HardDrive}
        />
        <StatCard
          label="Saved via optimization"
          value={formatBytes(savedBytes)}
          accent
          detail={`${metrics.image_count} stored · ${metering?.write_ops_total ?? 0} Class A writes`}
          icon={Sliders}
        />
        <StatCard
          label="Class B read ops"
          value={(metering?.read_ops_total ?? 0).toLocaleString()}
          detail={metering ? `${metering.edge_cache_hits} edge cache hits ($0)` : 'origin requests'}
          icon={Activity}
        />
        <StatCard
          label="Est. monthly overage"
          value={metering ? `$${metering.estimated_cost.total_usd.toFixed(4)}` : `$0.0000`}
          accent
          detail={
            metering
              ? `Cap $${metering.estimated_cost.spend_cap_usd.toFixed(2)} · $0 egress`
              : 'Egress & deletes unmetered'
          }
          icon={Database}
        />
      </div>

      {metering && (
        <section className="panel metering-panel" style={{ marginBottom: 22 }}>
          <PanelHeading
            icon={Database}
            eyebrow={`Billing cycle ${metering.billing_month}`}
            title="Multi-dimensional metering & rate card"
            action={
              <span className="live-label">
                <span className="status-dot" /> Time-weighted accounting
              </span>
            }
          />
          <div className="metering-grid">
            <div className="metering-cell">
              <span>storage_gb_months</span>
              <strong>{metering.storage_gb_months.toFixed(5)} GB-mo</strong>
              <small>
                Projected {metering.projected_storage_gb_months.toFixed(4)} GB-mo · Allocated{' '}
                {metering.allocated_storage_gb} GB
              </small>
            </div>
            <div className="metering-cell">
              <span>write_ops (Class A)</span>
              <strong>{metering.write_ops_total.toLocaleString()}</strong>
              <small>
                upload {metering.write_ops_breakdown.upload ?? 0} · list {metering.write_ops_breakdown.list ?? 0} · copy{' '}
                {metering.write_ops_breakdown.copy ?? 0}
              </small>
            </div>
            <div className="metering-cell">
              <span>read_ops (Class B)</span>
              <strong>{metering.read_ops_total.toLocaleString()}</strong>
              <small>
                fetch {metering.read_ops_breakdown.fetch ?? 0} · head {metering.read_ops_breakdown.head ?? 0} · transform{' '}
                {metering.read_ops_breakdown.transform_origin_read ?? 0}
              </small>
            </div>
            <div className="metering-cell">
              <span>Unmetered ($0.00)</span>
              <strong>{metering.edge_cache_hits.toLocaleString()} cache hits</strong>
              <small>Edge 304 hits, egress bandwidth, and delete ops are $0.00</small>
            </div>
          </div>
          {rateCard && (
            <div className="rate-card-strip">
              <span>
                Rate card: <b>${rateCard.storage_gb_month_usd.toFixed(3)}</b> / GB-month ·{' '}
                <b>${rateCard.write_ops_per_1m_usd.toFixed(2)}</b> / 1M Class A writes ·{' '}
                <b>${rateCard.read_ops_per_1m_usd.toFixed(2)}</b> / 1M Class B reads
              </span>
              <span>
                Egress: <b>$0.00</b> · Delete ops: <b>$0.00</b>
              </span>
            </div>
          )}
        </section>
      )}

      {metering?.cache_stats && (
        <section className="panel metering-panel" style={{ marginBottom: 22 }}>
          <PanelHeading
            icon={ShieldCheck}
            eyebrow="Multi-layer delivery optimization"
            title="Intelligent cache & R2 request reduction"
            action={
              <span className="live-label">
                <span className="status-dot" /> {metering.cache_stats.cache_hit_ratio.toFixed(1)}% hit ratio
              </span>
            }
          />
          <div className="metering-grid">
            <div className="metering-cell">
              <span>cache_hit_ratio</span>
              <strong className="accent">{metering.cache_stats.cache_hit_ratio.toFixed(1)}%</strong>
              <small>
                {metering.cache_stats.cache_hits.toLocaleString()} hits ({metering.cache_stats.app_cache_hits} app ·{' '}
                {metering.cache_stats.edge_304_hits} edge 304) / {metering.cache_stats.total_image_requests.toLocaleString()} reqs
              </small>
            </div>
            <div className="metering-cell">
              <span>r2_get_operations</span>
              <strong>{metering.cache_stats.r2_get_operations.toLocaleString()}</strong>
              <small>
                {metering.cache_stats.cache_misses.toLocaleString()} misses ·{' '}
                {metering.cache_stats.coalesced_requests.toLocaleString()} concurrent reads coalesced
              </small>
            </div>
            <div className="metering-cell">
              <span>bytes_offloaded</span>
              <strong className="accent">{formatBytes(metering.cache_stats.bytes_served_from_cache)}</strong>
              <small>
                Retrieved from R2: {formatBytes(metering.cache_stats.bytes_retrieved_from_r2)} · RAM:{' '}
                {formatBytes(metering.cache_stats.app_cache_bytes)} ({metering.cache_stats.app_cache_entries} entries)
              </small>
            </div>
            <div className="metering-cell">
              <span>delivery_latency</span>
              <strong>{metering.cache_stats.avg_delivery_time_ms.toFixed(2)} ms</strong>
              <small>
                Invalidations: {metering.cache_stats.cache_invalidations.toLocaleString()} · Cache errors:{' '}
                {metering.cache_stats.cache_errors}
              </small>
            </div>
          </div>
          <div className="rate-card-strip">
            <span>
              Public delivery path: <b>Browser Cache (1yr immutable)</b> → <b>Cloudflare CDN</b> →{' '}
              <b>App LRU Cache</b> → <b>Cloudflare R2 (miss only)</b>
            </span>
            <span>
              Private assets: <b>No public CDN caching</b> · Tenant-isolated auth keys
            </span>
          </div>
        </section>
      )}

      <div className="dashboard-grid">
        {isAdmin && !organization ? (
          <section className="panel panel-large">
            <PanelHeading
              icon={Building2}
              eyebrow="Organizations"
              title="Live workspaces"
              action={
                <button className="text-button" onClick={() => navigate('organizations')}>
                  Manage <ArrowUpRight size={14} />
                </button>
              }
            />
            {organizations.length ? (
              organizations.slice(0, 5).map((item) => (
                <button className="organization-row" key={item.id} onClick={() => onSelectOrganization(item.id)}>
                  <span className="organization-cell">
                    <span className="org-avatar">{item.initials}</span>
                    <span>
                      <strong>{item.name}</strong>
                      <small>{item.id}</small>
                    </span>
                  </span>
                  <span className="org-number">{item.image_count} images</span>
                  <span className="org-number">{formatBytes(item.storage_used_bytes)}</span>
                  <ArrowUpRight size={15} />
                </button>
              ))
            ) : (
              <div className="empty-state">No organizations have been created yet.</div>
            )}
          </section>
        ) : (
          <section className="panel panel-large">
            <PanelHeading
              icon={FileImage}
              eyebrow="Library"
              title="Recent optimized images"
              action={
                <button className="text-button" onClick={() => navigate('images')}>
                  View library <ArrowUpRight size={14} />
                </button>
              }
            />
            {images.length ? (
              <div className="asset-table">
                <div className="asset-table-head">
                  <span>Asset</span>
                  <span>Size</span>
                  <span>Uploaded</span>
                  <span>Status</span>
                  <span />
                </div>
                {images.slice(0, 5).map((image) => (
                  <AssetRow key={image.id} image={image} onPreview={() => onPreviewImage(image)} />
                ))}
              </div>
            ) : (
              <EmptyState title="No images yet" message="Upload an image to see it appear in this workspace." />
            )}
          </section>
        )}
        <section className="panel endpoint-panel">
          <PanelHeading icon={Code2} eyebrow="Developer access" title="Upload endpoint" />
          <div className="endpoint-url">
            POST <span>/v1/images</span>
          </div>
          <p className="panel-copy">Upload files using a server-side organization API key.</p>
          <div className="code-snippet">
            <div className="code-topline">
              <span>cURL</span>
            </div>
            <pre>
              <code>{`curl -X POST ${API_BASE_URL}/v1/images \\\n  -H "Authorization: Bearer $DENIVAPX_TOKEN" \\\n  -F "file=@./image.jpg"`}</code>
            </pre>
          </div>
          <button className="button button-light button-full" onClick={() => navigate('api-access')}>
            <KeyRound size={15} /> Manage API keys
          </button>
        </section>
        <section className="panel activity-panel">
          <PanelHeading
            icon={Activity}
            eyebrow="API telemetry"
            title="Recent requests"
            action={
              <span className="live-label">
                <span className="status-dot" /> Live data
              </span>
            }
          />
          {requests.length ? (
            <div className="request-table">
              <div className="request-head">
                <span>Method</span>
                <span>Route</span>
                <span>Status</span>
                <span>Duration</span>
                <span>When</span>
              </div>
              {requests.slice(0, 5).map((request, index) => (
                <div className="request-row" key={`${request.created_at}-${index}`}>
                  <span className={`method method-${request.method.toLowerCase()}`}>{request.method}</span>
                  <code>{request.route}</code>
                  <span>{request.status}</span>
                  <span>{request.duration_ms} ms</span>
                  <span className="muted-cell">{formatAgo(request.created_at)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state">API requests will appear here after activity begins.</div>
          )}
        </section>
      </div>
    </>
  )
}

function StatCard({
  label,
  value,
  detail,
  icon: Icon,
  accent = false,
}: {
  label: string
  value: string
  detail: string
  icon: typeof Activity
  accent?: boolean
}) {
  return (
    <div className="stat-card">
      <div className="stat-top">
        <span>{label}</span>
        <Icon size={16} />
      </div>
      <div className={`stat-value ${accent ? 'accent' : ''}`}>{value}</div>
      <div className="stat-bottom">
        <span>{detail}</span>
      </div>
    </div>
  )
}

function AssetRow({ image, onPreview }: { image: ImageRecord; onPreview: () => void }) {
  const previewThumbUrl = image.variants?.find((v) => v.name === 'thumb')?.url ?? image.url
  return (
    <div className="asset-row">
      <button type="button" className="asset-row-trigger" onClick={onPreview}>
        <img className="asset-thumb" src={previewThumbUrl} alt="" loading="lazy" />
        <div>
          <strong>{image.filename}</strong>
          <span>
            {image.width && image.height ? `${image.width}×${image.height}` : image.id}
            {image.savings_pct ? ` · -${image.savings_pct}% saved` : ''}
          </span>
        </div>
      </button>
      <span className="asset-size">{formatBytes(image.size_bytes)}</span>
      <span className="asset-date">{formatDate(image.created_at)}</span>
      <span className="status-tag ready">
        <Check size={12} /> {image.exif_stripped ? 'clean' : 'stored'}
      </span>
      <button
        type="button"
        className="icon-button tiny"
        onClick={onPreview}
        aria-label={`Preview ${image.filename}`}
        title="Preview image"
      >
        <Eye size={15} />
      </button>
    </div>
  )
}

function ImagesPage({
  images,
  searchTerm,
  setSearchTerm,
  openUpload,
  onPreviewImage,
  deleteImage,
  confirmDeleteImageId,
  cancelDelete,
  copyText,
}: {
  images: ImageRecord[]
  searchTerm: string
  setSearchTerm: (value: string) => void
  openUpload: () => void
  onPreviewImage: (image: ImageRecord) => void
  deleteImage: (image: ImageRecord) => void
  confirmDeleteImageId: string | null
  cancelDelete: () => void
  copyText: (value: string, message: string) => void
}) {
  return (
    <>
      <PageIntro
        eyebrow="Live image library"
        title="Stored & optimized images"
        description="Click any image to preview it in place, inspect compression savings, switch variants, or copy delivery URLs."
        actions={
          <button className="button button-accent" onClick={openUpload}>
            <Upload size={16} /> Upload image
          </button>
        }
      />
      <div className="library-toolbar">
        <div className="search-box">
          <Search size={16} />
          <input
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Search filename, title, or image ID"
          />
        </div>
        <div className="toolbar-meta">
          <span>{images.length} loaded</span>
        </div>
      </div>
      <section className="panel library-panel">
        {images.length ? (
          <>
            <div className="library-table-head">
              <span>Image & variants</span>
              <span>Type & dimensions</span>
              <span>Optimized size</span>
              <span>Delivery URL</span>
              <span>Uploaded</span>
              <span />
            </div>
            {images.map((image) => (
              <div className="library-row" key={image.id}>
                <div className="library-image-cell">
                  <button
                    type="button"
                    className="thumb-preview-btn"
                    onClick={() => onPreviewImage(image)}
                    aria-label={`Preview ${image.filename}`}
                  >
                    <img
                      className="asset-thumb large"
                      src={image.variants?.find((v) => v.name === 'thumb')?.url ?? image.url}
                      alt=""
                      loading="lazy"
                    />
                  </button>
                  <div>
                    <button
                      type="button"
                      className="text-button"
                      style={{ padding: 0, fontFamily: 'inherit', fontSize: 12, fontWeight: 600 }}
                      onClick={() => onPreviewImage(image)}
                    >
                      {image.filename}
                    </button>
                    <span>
                      {image.title || image.id}
                      {image.exif_stripped ? ' · EXIF stripped' : ''}
                    </span>
                    {image.variants && image.variants.length > 0 && (
                      <div className="variant-row">
                        {image.variants.map((variant) => (
                          <button
                            key={variant.name}
                            type="button"
                            className="variant-chip"
                            onClick={() => void copyText(variant.url, `${variant.name} variant URL copied.`)}
                            title={
                              variant.size_bytes > 0
                                ? `${variant.width}×${variant.height} (${formatBytes(variant.size_bytes)})`
                                : `${variant.width}×${variant.height} (on-demand)`
                            }
                          >
                            {variant.name} {variant.width}w <Copy size={10} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <span className="muted-cell">
                  {image.content_type}
                  {image.width && image.height ? ` · ${image.width}×${image.height}` : ''}
                </span>
                <span className="muted-cell">
                  {formatBytes(image.size_bytes)}
                  {image.savings_pct && image.savings_pct > 0 ? (
                    <span className="savings-badge" style={{ marginLeft: 6 }}>
                      -{image.savings_pct}%
                    </span>
                  ) : null}
                </span>
                <button className="url-cell" onClick={() => void copyText(image.url, 'Delivery URL copied.')}>
                  <span>{image.url}</span>
                  <Copy size={14} />
                </button>
                <span className="org-date">{formatDate(image.created_at)}</span>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}>
                  <button
                    type="button"
                    className="icon-button tiny"
                    aria-label={`Preview ${image.filename}`}
                    onClick={() => onPreviewImage(image)}
                  >
                    <Eye size={14} />
                  </button>
                  {confirmDeleteImageId === image.id ? (
                    <>
                      <button
                        className="button button-danger"
                        style={{ minHeight: 28, padding: '0 8px' }}
                        onClick={() => deleteImage(image)}
                      >
                        Confirm
                      </button>
                      <button className="icon-button tiny" onClick={cancelDelete} aria-label="Cancel delete">
                        <X size={14} />
                      </button>
                    </>
                  ) : (
                    <button
                      className="icon-button tiny"
                      aria-label={`Delete ${image.filename}`}
                      onClick={() => deleteImage(image)}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </>
        ) : (
          <EmptyState title="No matching images" message="Images uploaded to this workspace will be listed here." />
        )}
      </section>
    </>
  )
}

function OrganizationsPage({
  organizations,
  openOrganization,
  createOrganization,
  isAdmin,
}: {
  organizations: Organization[]
  openOrganization: (organizationId: string) => void
  createOrganization: () => void
  isAdmin: boolean
}) {
  return (
    <>
      <PageIntro
        eyebrow={isAdmin ? 'Platform organization directory' : 'Your organization workspaces'}
        title={isAdmin ? 'Live organizations' : 'Your organizations'}
        description={
          isAdmin
            ? 'All organizations and their image usage, loaded from the server.'
            : 'Create and switch between your private workspaces. Each workspace has separate images, API keys, and policies.'
        }
        actions={
          <button className="button button-dark" onClick={createOrganization}>
            <Plus size={16} /> Create organization
          </button>
        }
      />
      <div className="org-summary-strip">
        <div>
          <span>Organizations</span>
          <strong>{organizations.length}</strong>
        </div>
        <div>
          <span>Active</span>
          <strong>{organizations.filter((organization) => organization.status === 'active').length}</strong>
        </div>
        <div>
          <span>Images stored</span>
          <strong>{organizations.reduce((count, organization) => count + organization.image_count, 0)}</strong>
        </div>
        <div>
          <span>Storage used</span>
          <strong>
            {formatBytes(organizations.reduce((bytes, organization) => bytes + organization.storage_used_bytes, 0))}
          </strong>
        </div>
      </div>
      <section className="panel organization-panel">
        <div className="organization-table-head">
          <span>Organization</span>
          <span>API keys</span>
          <span>Images</span>
          <span>Storage</span>
          <span>Last activity</span>
          <span>Status</span>
          <span />
        </div>
        {organizations.length ? (
          organizations.map((organization) => (
            <button
              className="organization-row"
              key={organization.id}
              onClick={() => openOrganization(organization.id)}
            >
              <span className="organization-cell">
                <span className="org-avatar" style={{ background: organization.color }}>
                  {organization.initials}
                </span>
                <span>
                  <strong>{organization.name}</strong>
                  <small>
                    {organization.id} · {organization.storage_driver || 'DVX_OBJECT_STORE'}
                  </small>
                </span>
              </span>
              <code className="org-key">{organization.access_key}</code>
              <span className="org-number">{organization.image_count.toLocaleString()}</span>
              <span className="org-number">
                {formatBytes(organization.storage_used_bytes)}{' '}
                <small>/ {formatBytes(organization.storage_limit_bytes)}</small>
              </span>
              <span className="org-date">{formatDate(organization.last_active)}</span>
              <span className="status-tag ready">
                <span className="status-dot" />
                {organization.status}
              </span>
              <ArrowUpRight size={15} />
            </button>
          ))
        ) : (
          <EmptyState
            title={isAdmin ? 'No organizations' : 'No workspaces yet'}
            message={
              isAdmin
                ? 'Create an organization to get started.'
                : 'Create your first private organization workspace to get started.'
            }
          />
        )}
      </section>
    </>
  )
}

function OrganizationDetailPage({
  organization,
  images,
  apiKeys,
  oneTimeKey,
  showToken,
  setShowToken,
  openUpload,
  onPreviewImage,
  copyText,
  clearOneTimeKey,
  revokeApiKey,
  confirmRevokeKeyId,
  cancelRevoke,
  createApiKey,
  back,
}: {
  organization: Organization
  images: ImageRecord[]
  apiKeys: ApiKey[]
  oneTimeKey: string
  showToken: boolean
  setShowToken: (visible: boolean) => void
  openUpload: () => void
  onPreviewImage: (image: ImageRecord) => void
  copyText: (value: string, message: string) => void
  clearOneTimeKey: () => void
  revokeApiKey: (key: ApiKey) => void
  confirmRevokeKeyId: string | null
  cancelRevoke: () => void
  createApiKey: () => void
  back: () => void
}) {
  return (
    <>
      <div className="detail-back">
        <button className="text-button" onClick={back}>
          ← All organizations
        </button>
      </div>
      <PageIntro
        eyebrow="Live organization account"
        title={organization.name}
        description={`Persisted workspace data for ${organization.slug}.`}
        actions={
          <button className="button button-dark" onClick={openUpload}>
            <Upload size={16} /> Upload image
          </button>
        }
      />
      {oneTimeKey && (
        <OneTimeKey
          token={oneTimeKey}
          show={showToken}
          setShow={setShowToken}
          copyText={copyText}
          clear={clearOneTimeKey}
        />
      )}
      <div className="org-detail-grid">
        <section className="panel org-metrics-panel">
          <div className="org-metric">
            <span>Image count</span>
            <strong>{organization.image_count.toLocaleString()}</strong>
          </div>
          <div className="org-metric">
            <span>Storage used</span>
            <strong>{formatBytes(organization.storage_used_bytes)}</strong>
          </div>
          <div className="org-metric">
            <span>Storage limit</span>
            <strong>{formatBytes(organization.storage_limit_bytes)}</strong>
          </div>
        </section>
        <section className="panel org-key-panel">
          <PanelHeading
            icon={KeyRound}
            eyebrow="API access"
            title="Organization keys"
            action={
              <button className="button button-light" onClick={createApiKey}>
                <Plus size={14} /> Create key
              </button>
            }
          />
          {apiKeys.map((key) => (
            <KeyRow
              key={key.id}
              apiKey={key}
              revoke={() => revokeApiKey(key)}
              confirming={confirmRevokeKeyId === key.id}
              cancelRevoke={cancelRevoke}
            />
          ))}
          {!apiKeys.length && <div className="empty-state">No API keys are available.</div>}
        </section>
      </div>
      <section className="panel org-images-panel">
        <PanelHeading
          icon={FileImage}
          eyebrow="Stored records"
          title={`${organization.name} images`}
          action={<span className="panel-count">{images.length} loaded</span>}
        />
        {images.length ? (
          images.map((image) => <AssetRow key={image.id} image={image} onPreview={() => onPreviewImage(image)} />)
        ) : (
          <EmptyState title="No uploads yet" message="This organization's uploaded images will appear here." />
        )}
      </section>
    </>
  )
}

function OneTimeKey({
  token,
  show,
  setShow,
  copyText,
  clear,
}: {
  token: string
  show: boolean
  setShow: (value: boolean) => void
  copyText: (value: string, message: string) => void
  clear: () => void
}) {
  return (
    <div className="one-time-key">
      <div>
        <div className="one-time-key-title">
          <span className="view-once-badge">VIEW ONCE</span>
          <strong>API Secret Key</strong>
        </div>
        <span>The server stores only its hash. Copy this secret now before dismissing.</span>
      </div>
      <code>{show ? token : `${token.slice(0, 12)}••••••••••••`}</code>
      <div className="one-time-key-actions">
        <button className="button button-light" type="button" onClick={() => setShow(!show)}>
          {show ? 'Hide' : 'Reveal'}
        </button>
        <button
          className="button button-accent"
          type="button"
          onClick={() => {
            void copyText(token, 'API key copied. Dismiss when saved securely.')
          }}
        >
          <Copy size={14} /> Copy key
        </button>
        <button
          className="icon-button"
          type="button"
          aria-label="Dismiss secret key"
          title="Dismiss secret key"
          onClick={clear}
        >
          <X size={16} />
        </button>
      </div>
    </div>
  )
}

function KeyRow({
  apiKey,
  revoke,
  confirming,
  cancelRevoke,
}: {
  apiKey: ApiKey
  revoke: () => void
  confirming: boolean
  cancelRevoke: () => void
}) {
  return (
    <div className="token-row">
      <div className="token-status">
        <span className={`status-dot ${apiKey.revoked ? 'revoked-dot' : ''}`} />
        <div>
          <strong>{apiKey.name}</strong>
          <span>
            {apiKey.revoked
              ? 'Revoked'
              : `Created ${formatDate(apiKey.created_at)} · Last used ${formatDate(apiKey.last_used_at)}`}
          </span>
        </div>
      </div>
      <code>{apiKey.prefix}••••••••</code>
      {!apiKey.revoked && confirming && (
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="button button-danger" onClick={revoke}>
            Confirm revoke
          </button>
          <button className="button button-light" onClick={cancelRevoke}>
            Cancel
          </button>
        </div>
      )}
      {!apiKey.revoked && !confirming && (
        <button className="button button-danger" onClick={revoke}>
          <Trash2 size={14} /> Revoke
        </button>
      )}
      {apiKey.revoked && <span className="status-tag processing">revoked</span>}
    </div>
  )
}

function ApiAccessPage({
  organization,
  apiKeys,
  oneTimeKey,
  showToken,
  setShowToken,
  createApiKey,
  revokeApiKey,
  confirmRevokeKeyId,
  cancelRevoke,
  copyText,
  requests,
  clearOneTimeKey,
  autoConvertFormat,
  customDomain,
  effectiveCdnBaseUrl,
  cdnSource,
  hasEdgeTelemetrySecret,
  cdnCacheMode,
  openDeliverySettings,
}: {
  organization: Organization | null
  apiKeys: ApiKey[]
  oneTimeKey: string
  showToken: boolean
  setShowToken: (value: boolean) => void
  createApiKey: () => void
  revokeApiKey: (key: ApiKey) => void
  confirmRevokeKeyId: string | null
  cancelRevoke: () => void
  copyText: (value: string, message: string) => void
  requests: RequestRecord[]
  clearOneTimeKey: () => void
  autoConvertFormat: string
  customDomain: string | null
  effectiveCdnBaseUrl: string | null
  cdnSource: 'workspace_custom_domain' | 'server_env' | 'origin_fallback'
  hasEdgeTelemetrySecret: boolean
  cdnCacheMode: 'cloudflare_custom_domain' | 'r2_dev_unoptimized' | 'origin_direct'
  openDeliverySettings: () => void
}) {
  const [pkgManager, setPkgManager] = useState<'npm' | 'pnpm' | 'yarn' | 'bun' | 'pip'>('npm')
  const [codeTab, setCodeTab] = useState<'node' | 'nextjs' | 'python' | 'curl'>('node')
  const [methodFilter, setMethodFilter] = useState<'all' | 'create' | 'read' | 'update' | 'delete'>('all')
  const [embedActiveKey, setEmbedActiveKey] = useState(false)

  const resolvedApiBase = API_BASE_URL || (typeof window !== 'undefined' ? window.location.origin : 'https://api.denivapx.com')
  const activeKeyCount = apiKeys.filter((k) => !k.revoked).length
  const tokenPlaceholder = embedActiveKey && oneTimeKey ? oneTimeKey : 'dvx_live_your_api_key_here'
  const effectiveFormat = (autoConvertFormat || 'webp').toLowerCase()

  const installCommand = {
    npm: 'npm install denivapx@0.2.0',
    pnpm: 'pnpm add denivapx@0.2.0',
    yarn: 'yarn add denivapx@0.2.0',
    bun: 'bun add denivapx@0.2.0',
    pip: 'pip install denivapx==0.2.0',
  }[pkgManager]

  const resolvedCdnEnv = effectiveCdnBaseUrl || customDomain || 'https://cdn.example.com'
  const envSnippet = [
    `# Denivapx workspace: ${organization?.name ?? 'Default'} (${organization?.id ?? 'org_id'})`,
    `DENIVAPX_BASE_URL=${resolvedApiBase}`,
    `DENIVAPX_CDN_BASE_URL=${resolvedCdnEnv}`,
    `DENIVAPX_TOKEN=${tokenPlaceholder}`,
  ].join('\n')

  const sdkMethods: Array<{
    id: string
    category: 'create' | 'read' | 'update' | 'delete'
    categoryLabel: string
    httpMethod: 'POST' | 'GET' | 'PATCH' | 'DELETE'
    endpoint: string
    signature: string
    title: string
    summary: string
    snippet: string
  }> = [
    {
      id: 'upload',
      category: 'create',
      categoryLabel: 'Create · Single',
      httpMethod: 'POST',
      endpoint: '/v1/images',
      signature: 'denivapx.images.upload({ file, filename, contentType, title?, description? })',
      title: 'Upload a single image',
      summary: `Accepts Buffer, Blob, File, or Uint8Array. Automatically optimizes and saves as .${effectiveFormat} with immutable cache headers.`,
      snippet: `const image = await denivapx.images.upload({
  file: await readFile("./hero.png"),
  filename: "hero.png",
  contentType: "image/png",
  title: "Hero banner",
});
console.log(image.id, image.filename, image.url);`,
    },
    {
      id: 'uploadMany',
      category: 'create',
      categoryLabel: 'Create · Multi',
      httpMethod: 'POST',
      endpoint: '/v1/images/bulk',
      signature: 'denivapx.images.uploadMany(files, { title?, description? })',
      title: 'Upload multiple images in one request',
      summary: `Batch-upload an array of files in a single multipart request. Each image is converted to .${effectiveFormat} independently.`,
      snippet: `const uploaded = await denivapx.images.uploadMany([
  { file: await readFile("./one.jpg"), filename: "one.jpg", contentType: "image/jpeg" },
  { file: await readFile("./two.png"), filename: "two.png", contentType: "image/png" },
], { title: "Product gallery" });`,
    },
    {
      id: 'list',
      category: 'read',
      categoryLabel: 'Read · List',
      httpMethod: 'GET',
      endpoint: '/v1/images',
      signature: 'denivapx.images.list()',
      title: 'List workspace images',
      summary: 'Returns all active images in the scoped workspace with cached delivery URLs, dimensions, sizes, and responsive variants.',
      snippet: `const images = await denivapx.images.list();
for (const img of images) {
  console.log(img.id, img.filename, img.url);
}`,
    },
    {
      id: 'get',
      category: 'read',
      categoryLabel: 'Read · Single',
      httpMethod: 'GET',
      endpoint: '/v1/images/:id',
      signature: 'denivapx.images.get(imageId)',
      title: 'Fetch a single image by ID',
      summary: 'Retrieves full metadata, current versioned URL, ETag, and generated variant URLs for one image.',
      snippet: `const image = await denivapx.images.get("img-id-1");
console.log(image.url, image.variants);`,
    },
    {
      id: 'update',
      category: 'update',
      categoryLabel: 'Update · Metadata & File',
      httpMethod: 'PATCH',
      endpoint: '/v1/images/:id',
      signature: 'denivapx.images.update(imageId, { title?, description?, filename?, file?, contentType? })',
      title: 'Update metadata or replace image file',
      summary: `Sends JSON for metadata-only edits or multipart form-data when replacing the binary. Re-encodes replacements to .${effectiveFormat}, rotates the version hash, and invalidates cached responses automatically.`,
      snippet: `// Update title & description only
await denivapx.images.update(image.id, {
  title: "Summer hero v2",
  description: "Updated landing banner",
});

// Or replace the image file + metadata in one call
const updated = await denivapx.images.update(image.id, {
  file: await readFile("./hero-v2.png"),
  filename: "hero-v2.png",
  contentType: "image/png",
  title: "Summer hero v2",
});`,
    },
    {
      id: 'delete',
      category: 'delete',
      categoryLabel: 'Delete · Single',
      httpMethod: 'DELETE',
      endpoint: '/v1/images/:id',
      signature: 'denivapx.images.delete(imageId)',
      title: 'Delete a single image',
      summary: 'Removes the image, its responsive variants, and purges its cached delivery entries immediately.',
      snippet: `await denivapx.images.delete("img-id-1");`,
    },
    {
      id: 'deleteMany',
      category: 'delete',
      categoryLabel: 'Delete · Multi',
      httpMethod: 'POST',
      endpoint: '/v1/images/bulk/delete',
      signature: 'denivapx.images.deleteMany(imageIds)  // or delete(imageIds)',
      title: 'Delete multiple images in one go',
      summary: 'Deletes up to 100 images in a single request and returns deletedCount, deletedIds, and notFoundIds.',
      snippet: `const result = await denivapx.images.deleteMany(["img-id-1", "img-id-2"]);
// Shorthand also supported: await denivapx.images.delete(["img-id-1", "img-id-2"]);
console.log(result.deletedCount, result.deletedIds, result.notFoundIds);`,
    },
  ]

  const visibleMethods =
    methodFilter === 'all' ? sdkMethods : sdkMethods.filter((method) => method.category === methodFilter)

  const codeSnippets: Record<'node' | 'nextjs' | 'python' | 'curl', { label: string; code: string }> = {
    node: {
      label: 'Node.js / TypeScript (denivapx)',
      code: `import { Denivapx } from "denivapx";
import { readFile } from "node:fs/promises";

// Reads DENIVAPX_TOKEN and DENIVAPX_BASE_URL automatically from .env
const denivapx = new Denivapx();

// CREATE — Upload PNG/JPEG (auto-saved as .${effectiveFormat} with immutable caching)
const image = await denivapx.images.upload({
  file: await readFile("./hero.png"),
  filename: "hero.png",
  contentType: "image/png",
  title: "Hero banner",
});

// UPDATE — Edit metadata or swap the underlying file (cache auto-invalidates)
const updated = await denivapx.images.update(image.id, {
  title: "Hero banner v2",
  file: await readFile("./hero-v2.png"),
  filename: "hero-v2.png",
  contentType: "image/png",
});

// DELETE — Remove a single image or delete multiple images in one go
await denivapx.images.delete(updated.id);
await denivapx.images.deleteMany(["img-id-1", "img-id-2"]);`,
    },
    nextjs: {
      label: 'Next.js App Router (app/api/images/route.ts)',
      code: `import { NextResponse } from "next/server";
import { Denivapx } from "denivapx";

const denivapx = Denivapx.fromEnv();

export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file") as File;
  if (!file) return NextResponse.json({ error: "Missing file" }, { status: 400 });

  const uploaded = await denivapx.images.upload({
    file,
    filename: file.name,
    contentType: file.type,
  });
  return NextResponse.json({ id: uploaded.id, url: uploaded.url, variants: uploaded.variants });
}

export async function PATCH(req: Request) {
  const { id, title, description } = await req.json();
  const updated = await denivapx.images.update(id, { title, description });
  return NextResponse.json(updated);
}

export async function DELETE(req: Request) {
  const { ids } = await req.json(); // string or string[]
  const result = Array.isArray(ids)
    ? await denivapx.images.deleteMany(ids)
    : await denivapx.images.delete(ids);
  return NextResponse.json({ ok: true, result });
}`,
    },
    python: {
      label: 'Python SDK (denivapx)',
      code: `from pathlib import Path
from denivapx import Denivapx

client = Denivapx(
    base_url="${resolvedApiBase}",
    token="${tokenPlaceholder}",
)

image = client.images.upload(
    Path("./hero.png").read_bytes(),
    filename="hero.png",
    content_type="image/png",
    title="Hero banner",
)

print(image.filename, image.url)  # Saved as .${effectiveFormat}`,
    },
    curl: {
      label: 'REST API (cURL — Create · Update · Delete)',
      code: `# 1. Create (upload)
curl -X POST "${resolvedApiBase}/v1/images" \\
  -H "Authorization: Bearer ${embedActiveKey && oneTimeKey ? oneTimeKey : '$DENIVAPX_TOKEN'}" \\
  -F "file=@./hero.png" \\
  -F "title=Hero banner"

# 2. Update metadata (or pass -F "file=@./hero-v2.png" to replace file)
curl -X PATCH "${resolvedApiBase}/v1/images/IMAGE_ID" \\
  -H "Authorization: Bearer ${embedActiveKey && oneTimeKey ? oneTimeKey : '$DENIVAPX_TOKEN'}" \\
  -H "Content-Type: application/json" \\
  -d '{"title":"Hero banner v2"}'

# 3. Delete single or bulk
curl -X DELETE "${resolvedApiBase}/v1/images/IMAGE_ID" \\
  -H "Authorization: Bearer ${embedActiveKey && oneTimeKey ? oneTimeKey : '$DENIVAPX_TOKEN'}"

curl -X POST "${resolvedApiBase}/v1/images/bulk/delete" \\
  -H "Authorization: Bearer ${embedActiveKey && oneTimeKey ? oneTimeKey : '$DENIVAPX_TOKEN'}" \\
  -H "Content-Type: application/json" \\
  -d '{"ids":["IMAGE_ID_1","IMAGE_ID_2"]}'`,
    },
  }

  return (
    <>
      <PageIntro
        eyebrow="Live developer access"
        title="API keys & easy SDK integration"
        description="Connect your app in 60 seconds with the denivapx npm package — full Create, Read, Update, and Delete (single & bulk) support."
        actions={
          <button className="button button-accent" disabled={!organization} onClick={createApiKey}>
            <Plus size={16} /> Create API key
          </button>
        }
      />

      {oneTimeKey && (
        <OneTimeKey
          token={oneTimeKey}
          show={showToken}
          setShow={setShowToken}
          copyText={copyText}
          clear={clearOneTimeKey}
        />
      )}

      {/* R2-Style Access Clarity & Connection Details */}
      <section className="panel clarity-panel">
        <PanelHeading
          icon={Globe}
          eyebrow="Access clarity"
          title="Workspace connection details"
          action={
            <button
              type="button"
              className="button button-light"
              onClick={() => void copyText(envSnippet, '.env snippet copied to clipboard.')}
            >
              <Copy size={13} /> Copy .env
            </button>
          }
        />

        <div className="readiness-strip">
          <div className="readiness-item ready">
            <CheckCircle2 size={14} />
            <span>1. Workspace ready ({organization?.slug ?? 'default'})</span>
          </div>
          <div className={`readiness-item ${activeKeyCount > 0 ? 'ready' : 'pending'}`}>
            {activeKeyCount > 0 ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
            <span>
              2. {activeKeyCount > 0 ? `${activeKeyCount} active API key${activeKeyCount === 1 ? '' : 's'}` : 'No active API key yet'}
            </span>
            {activeKeyCount === 0 && organization && (
              <button type="button" className="readiness-cta" onClick={createApiKey}>
                Generate key
              </button>
            )}
          </div>
          <div className="readiness-item ready">
            <CheckCircle2 size={14} />
            <span>3. Default save format: .{effectiveFormat} · 1yr immutable cache</span>
          </div>
        </div>

        <div className="integration-clarity-grid">
          <div className="clarity-tile">
            <span className="clarity-label">API Endpoint (DENIVAPX_BASE_URL)</span>
            <div className="clarity-value-row">
              <code>{resolvedApiBase}</code>
              <button
                type="button"
                className="code-copy"
                aria-label="Copy API endpoint"
                onClick={() => void copyText(resolvedApiBase, 'API endpoint copied.')}
              >
                <Copy size={13} />
              </button>
            </div>
          </div>

          <div className="clarity-tile">
            <span className="clarity-label">npm SDK Package</span>
            <div className="clarity-value-row">
              <code>npm install denivapx@0.2.0</code>
              <button
                type="button"
                className="code-copy"
                aria-label="Copy npm install command"
                onClick={() => void copyText('npm install denivapx@0.2.0', 'npm install command copied.')}
              >
                <Copy size={13} />
              </button>
            </div>
          </div>

          <div className="clarity-tile">
            <span className="clarity-label">Organization ID</span>
            <div className="clarity-value-row">
              <code>{organization?.id ?? 'Select workspace'}</code>
              {organization && (
                <button
                  type="button"
                  className="code-copy"
                  aria-label="Copy organization ID"
                  onClick={() => void copyText(organization.id, 'Organization ID copied.')}
                >
                  <Copy size={13} />
                </button>
              )}
            </div>
          </div>

          <div className="clarity-tile">
            <span className="clarity-label">CDN Base URL (DENIVAPX_CDN_BASE_URL)</span>
            <div className="clarity-value-row">
              <code className={effectiveCdnBaseUrl ? '' : 'is-warn'}>
                {effectiveCdnBaseUrl
                  ? `${effectiveCdnBaseUrl} (${cdnSource === 'workspace_custom_domain' ? 'workspace' : 'server env'})`
                  : 'Not configured (origin fallback)'}
              </code>
              <button
                type="button"
                className="code-copy"
                aria-label="Open CDN settings"
                title="Open CDN settings"
                onClick={openDeliverySettings}
              >
                <Settings2 size={13} />
              </button>
              <button
                type="button"
                className="code-copy"
                aria-label="Copy CDN base URL"
                onClick={() =>
                  void copyText(
                    resolvedCdnEnv,
                    effectiveCdnBaseUrl ? 'CDN base URL copied.' : 'Example CDN URL copied.',
                  )
                }
              >
                <Copy size={13} />
              </button>
            </div>
          </div>

          <div className="clarity-tile">
            <span className="clarity-label">Delivery, Format & Telemetry</span>
            <div className="clarity-value-row">
              <code>
                .{effectiveFormat} · {cdnCacheMode === 'cloudflare_custom_domain' ? 'CDN Active' : cdnCacheMode === 'r2_dev_unoptimized' ? 'Unoptimized r2.dev' : 'Origin Direct'} · {hasEdgeTelemetrySecret ? 'Edge Secret Set' : 'Bearer Telemetry'}
              </code>
            </div>
          </div>
        </div>
      </section>

      {/* R2-Style 3-Step Quickstart */}
      <section className="panel sdk-panel">
        <PanelHeading
          icon={Code2}
          eyebrow="3-step quickstart"
          title="Integrate with the denivapx npm package"
          action={
            <span className="secure-label">
              <ShieldCheck size={13} /> Auto-saves as .{effectiveFormat}
            </span>
          }
        />

        <div className="quickstart-grid">
          <div className="quickstart-step">
            <div className="quickstart-step-head">
              <span className="step-num">01</span>
              <div>
                <strong>Install the SDK</strong>
                <span>Zero native dependencies — uses standard fetch, FormData, and Blob.</span>
              </div>
              <div className="snippet-tabs">
                {(['npm', 'pnpm', 'yarn', 'bun', 'pip'] as const).map((pm) => (
                  <button
                    key={pm}
                    type="button"
                    className={`snippet-tab ${pkgManager === pm ? 'active' : ''}`}
                    onClick={() => setPkgManager(pm)}
                  >
                    {pm}
                  </button>
                ))}
              </div>
            </div>
            <div className="code-snippet">
              <div className="code-topline">
                <span>Terminal ({pkgManager})</span>
                <button
                  type="button"
                  className="code-copy"
                  onClick={() => void copyText(installCommand, `Copied "${installCommand}".`)}
                >
                  <Copy size={13} />
                </button>
              </div>
              <pre>
                <code>{installCommand}</code>
              </pre>
            </div>
          </div>

          <div className="quickstart-step">
            <div className="quickstart-step-head">
              <span className="step-num">02</span>
              <div>
                <strong>Drop into your .env.local</strong>
                <span>Keep DENIVAPX_TOKEN server-side. new Denivapx() reads both variables automatically.</span>
              </div>
              {oneTimeKey && (
                <label className="env-key-toggle">
                  <input
                    type="checkbox"
                    checked={embedActiveKey}
                    onChange={(e) => setEmbedActiveKey(e.target.checked)}
                  />
                  <span>Insert new key</span>
                </label>
              )}
            </div>
            <div className="code-snippet">
              <div className="code-topline">
                <span>.env.local</span>
                <button
                  type="button"
                  className="code-copy"
                  onClick={() => void copyText(envSnippet, '.env.local variables copied.')}
                >
                  <Copy size={13} />
                </button>
              </div>
              <pre>
                <code>{envSnippet}</code>
              </pre>
            </div>
          </div>

          <div className="quickstart-step">
            <div className="quickstart-step-head">
              <span className="step-num">03</span>
              <div>
                <strong>Create, update & delete images</strong>
                <span>Every uploaded or replaced image is saved as .{effectiveFormat} by default and cached at the edge.</span>
              </div>
              <div className="snippet-tabs">
                {(['node', 'nextjs', 'python', 'curl'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    className={`snippet-tab ${codeTab === tab ? 'active' : ''}`}
                    onClick={() => setCodeTab(tab)}
                  >
                    {tab === 'node' ? 'Node / TS' : tab === 'nextjs' ? 'Next.js' : tab === 'python' ? 'Python' : 'cURL'}
                  </button>
                ))}
              </div>
            </div>
            <div className="code-snippet">
              <div className="code-topline">
                <span>{codeSnippets[codeTab].label}</span>
                <button
                  type="button"
                  className="code-copy"
                  onClick={() => void copyText(codeSnippets[codeTab].code, 'Integration snippet copied.')}
                >
                  <Copy size={13} />
                </button>
              </div>
              <pre>
                <code>{codeSnippets[codeTab].code}</code>
              </pre>
            </div>
          </div>
        </div>

        <p className="security-note">
          <ShieldCheck size={15} />
          <span>SDK access uses scoped organization bearer keys. Dashboard sessions are verified separately by the Denivapx control plane.</span>
        </p>
      </section>

      {/* SDK & REST Methods Reference (Create, Read, Update, Delete) */}
      <section className="panel sdk-methods-panel">
        <PanelHeading
          icon={Sliders}
          eyebrow="SDK & REST methods"
          title="Create, Read, Update & Delete reference"
          action={
            <div className="snippet-tabs" role="tablist" aria-label="Filter SDK methods">
              {(
                [
                  { id: 'all', label: 'All (7)' },
                  { id: 'create', label: 'Create' },
                  { id: 'read', label: 'Read' },
                  { id: 'update', label: 'Update' },
                  { id: 'delete', label: 'Delete' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={methodFilter === tab.id}
                  className={`snippet-tab ${methodFilter === tab.id ? 'active' : ''}`}
                  onClick={() => setMethodFilter(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          }
        />

        <p className="panel-copy">
          Every method in the <code>denivapx</code> npm package maps directly to a scoped REST endpoint authenticated with <code>Authorization: Bearer &lt;token&gt;</code>.
        </p>

        <div className="sdk-methods-grid">
          {visibleMethods.map((method) => (
            <article className="sdk-method-card" key={method.id}>
              <div className="sdk-method-top">
                <div className="sdk-method-route">
                  <span className={`sdk-method-badge method-${method.httpMethod.toLowerCase()}`}>
                    {method.httpMethod}
                  </span>
                  <code>{method.endpoint}</code>
                </div>
                <span className={`sdk-method-op op-${method.category}`}>{method.categoryLabel}</span>
              </div>

              <div className="sdk-method-body">
                <strong>{method.title}</strong>
                <code className="sdk-method-sig">{method.signature}</code>
                <p>{method.summary}</p>
              </div>

              <div className="code-snippet sdk-method-code">
                <div className="code-topline">
                  <span>denivapx (Node / TS)</span>
                  <button
                    type="button"
                    className="code-copy"
                    aria-label={`Copy ${method.title} snippet`}
                    onClick={() => void copyText(method.snippet, `Copied ${method.id} snippet.`)}
                  >
                    <Copy size={13} />
                  </button>
                </div>
                <pre>
                  <code>{method.snippet}</code>
                </pre>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="panel token-panel">
        <PanelHeading
          icon={KeyRound}
          eyebrow="Credentials"
          title={organization?.name ?? 'Select an organization'}
          action={
            <span className="secure-label">
              <LockKeyhole size={13} /> Hashed at rest
            </span>
          }
        />
        <p className="panel-copy">
          Use bearer tokens only in server-side applications. Do not expose them in browser code or public repositories.
        </p>
        {apiKeys.map((key) => (
          <KeyRow
            key={key.id}
            apiKey={key}
            revoke={() => revokeApiKey(key)}
            confirming={confirmRevokeKeyId === key.id}
            cancelRevoke={cancelRevoke}
          />
        ))}
        {!apiKeys.length && <div className="empty-state">No API keys created yet.</div>}
      </section>
      <section className="panel request-panel">
        <PanelHeading icon={Activity} eyebrow="Recent API usage" title="Request activity" />
        {requests.length ? (
          requests.map((request, index) => (
            <div className="request-row" key={`${request.created_at}-${index}`}>
              <span className={`method method-${request.method.toLowerCase()}`}>{request.method}</span>
              <code>{request.route}</code>
              <span>{request.status}</span>
              <span>{request.duration_ms} ms</span>
              <span>{formatAgo(request.created_at)}</span>
            </div>
          ))
        ) : (
          <div className="empty-state">
            Requests made with generated organization keys appear after the first SDK/API call.
          </div>
        )}
      </section>
    </>
  )
}

function ToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string
  description: string
  checked: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <div className="toggle-row">
      <div>
        <strong>{title}</strong>
        <span>{description}</span>
      </div>
      <button
        type="button"
        className={`switch-btn ${checked ? 'on' : ''}`}
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
      >
        {checked ? 'Enabled' : 'Off'}
      </button>
    </div>
  )
}

function SettingsPage(props: {
  organization: Organization
  activeTab: SettingsTab
  setActiveTab: (tab: SettingsTab) => void
  filenameStrategy: 'title' | 'id'
  setFilenameStrategy: (v: 'title' | 'id') => void
  maxUploadBytes: number
  setMaxUploadBytes: (v: number) => void
  storageLimitBytes: number
  setStorageLimitBytes: (v: number) => void
  monthlyWriteOpsLimit: number
  setMonthlyWriteOpsLimit: (v: number) => void
  monthlyReadOpsLimit: number
  setMonthlyReadOpsLimit: (v: number) => void
  monthlySpendCapUsd: number
  setMonthlySpendCapUsd: (v: number) => void
  usedBytes: number
  allowedExtensions: string[]
  autoConvertFormat: 'original' | 'webp' | 'avif' | 'jpeg' | 'png'
  setAutoConvertFormat: (v: 'original' | 'webp' | 'avif' | 'jpeg' | 'png') => void
  compressionQuality: number
  setCompressionQuality: (v: number) => void
  lossless: boolean
  setLossless: (v: boolean) => void
  maxWidth: number
  setMaxWidth: (v: number) => void
  maxHeight: number
  setMaxHeight: (v: number) => void
  stripExif: boolean
  setStripExif: (v: boolean) => void
  generateVariants: boolean
  setGenerateVariants: (v: boolean) => void
  customDomain: string
  setCustomDomain: (v: string) => void
  allowedOriginsText: string
  setAllowedOriginsText: (v: string) => void
  enforceOriginAllowlist: boolean
  setEnforceOriginAllowlist: (v: boolean) => void
  requireSignedUrls: boolean
  setRequireSignedUrls: (v: boolean) => void
  urlTtlSeconds: number
  setUrlTtlSeconds: (v: number) => void
  cacheControlTtlSeconds: number
  setCacheControlTtlSeconds: (v: number) => void
  cacheMode: 'immutable' | 'revalidate'
  setCacheMode: (v: 'immutable' | 'revalidate') => void
  effectiveCacheControl?: string
  effectiveCdnBaseUrl: string | null
  cdnEnvConfigured: boolean
  cdnSource: 'workspace_custom_domain' | 'server_env' | 'origin_fallback'
  hasEdgeTelemetrySecret: boolean
  copyText: (value: string, message: string) => void
  storageDriver: DvxStorageDriver
  setStorageDriver: (v: DvxStorageDriver) => void
  objectStoreEndpoint: string
  setObjectStoreEndpoint: (v: string) => void
  objectStoreBucket: string
  setObjectStoreBucket: (v: string) => void
  objectStoreRegion: string
  setObjectStoreRegion: (v: string) => void
  objectStoreAccessKey: string
  setObjectStoreAccessKey: (v: string) => void
  objectStoreSecretKey: string
  setObjectStoreSecretKey: (v: string) => void
  hasObjectStoreCredentials: boolean
  retentionDays: string
  setRetentionDays: (v: string) => void
  capacityPolicy: 'block' | 'prune_oldest'
  setCapacityPolicy: (v: 'block' | 'prune_oldest') => void
  alertThresholdPct: number
  setAlertThresholdPct: (v: number) => void
  webhookUrl: string
  setWebhookUrl: (v: string) => void
  webhookSecret: string
  setWebhookSecret: (v: string) => void
  hasWebhookSecret: boolean
  webhookEvents: WebhookEventType[]
  setWebhookEvents: (v: WebhookEventType[]) => void
  webhookDeliveries: WebhookDeliveryRecord[]
  auditLogs: AuditLogRecord[]
  profileName: string
  setProfileName: (v: string) => void
  profileColor: string
  setProfileColor: (v: string) => void
  saveProfile: () => void
  purgeConfirmInput: string
  setPurgeConfirmInput: (v: string) => void
  purgeImages: () => void
  deleteOrgConfirmInput: string
  setDeleteOrgConfirmInput: (v: string) => void
  deleteOrganization: () => void
  saving: boolean
  reoptimizing: boolean
  settingsDirty: boolean
  imageCount: number
  saveSettings: () => void
  saveAndReoptimize: () => void
}) {
  const uploadMegabytes = Math.round(props.maxUploadBytes / 1024 ** 2)
  const storageGigabytes = Math.round(props.storageLimitBytes / 1024 ** 3)
  const customDomainHost = (() => {
    if (!props.customDomain.trim()) return ''
    try {
      return new URL(props.customDomain.trim()).hostname.toLowerCase()
    } catch {
      return ''
    }
  })()
  const isR2DevDomain = customDomainHost === 'r2.dev' || customDomainHost.endsWith('.r2.dev')
  const hasProductionCdnDomain = Boolean(customDomainHost && !isR2DevDomain)

  const toggleWebhookEvent = (ev: WebhookEventType) => {
    if (props.webhookEvents.includes(ev)) {
      props.setWebhookEvents(props.webhookEvents.filter((item) => item !== ev))
    } else {
      props.setWebhookEvents([...props.webhookEvents, ev])
    }
  }

  return (
    <>
      <PageIntro
        eyebrow="Workspace control plane"
        title="Optimization, delivery & governance"
        description="Configure image processing, origin access controls, DVX metering quotas, lifecycle rules, and audit governance."
        actions={
          props.activeTab !== 'governance' ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {props.settingsDirty && <span className="unsaved-pill">Unsaved changes</span>}
              <button
                type="button"
                className={`button ${props.settingsDirty ? 'button-accent' : 'button-dark'}`}
                disabled={props.saving || props.reoptimizing}
                onClick={props.saveSettings}
              >
                {props.saving ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          ) : undefined
        }
      />

      <div className="settings-tabs" role="tablist" aria-label="Workspace settings sections">
        <button
          className={`settings-tab ${props.activeTab === 'optimization' ? 'active' : ''}`}
          onClick={() => props.setActiveTab('optimization')}
        >
          <Sliders size={14} /> Optimization
        </button>
        <button
          className={`settings-tab ${props.activeTab === 'delivery' ? 'active' : ''}`}
          onClick={() => props.setActiveTab('delivery')}
        >
          <Globe size={14} /> Delivery & Security
        </button>
        <button
          className={`settings-tab ${props.activeTab === 'storage' ? 'active' : ''}`}
          onClick={() => props.setActiveTab('storage')}
        >
          <HardDrive size={14} /> Storage & Quotas
        </button>
        <button
          className={`settings-tab ${props.activeTab === 'webhooks' ? 'active' : ''}`}
          onClick={() => props.setActiveTab('webhooks')}
        >
          <Bell size={14} /> Webhooks
        </button>
        <button
          className={`settings-tab ${props.activeTab === 'governance' ? 'active' : ''}`}
          onClick={() => props.setActiveTab('governance')}
        >
          <History size={14} /> Governance & Danger Zone
        </button>
      </div>

      {props.activeTab === 'optimization' && (
        <div className="settings-grid">
          <section className="panel settings-panel">
            <PanelHeading icon={Settings2} eyebrow="Upload policy" title="Naming & size constraints" />
            <div className="form-stack">
              <label className="field">
                <span>Filename strategy</span>
                <select
                  value={props.filenameStrategy}
                  onChange={(e) => props.setFilenameStrategy(e.target.value as 'title' | 'id')}
                >
                  <option value="title">Title slug</option>
                  <option value="id">Immutable image ID</option>
                </select>
              </label>
              <label className="field">
                <span>Maximum upload size</span>
                <select
                  value={uploadMegabytes}
                  onChange={(e) => props.setMaxUploadBytes(Number(e.target.value) * 1024 ** 2)}
                >
                  {[5, 10, 25, 50].map((size) => (
                    <option key={size} value={size}>
                      {size} MB
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Accepted formats</span>
                <input value={props.allowedExtensions.map((ext) => ext?.toUpperCase()).join(', ')} readOnly />
              </label>
            </div>
          </section>

          <section className="panel settings-panel">
            <PanelHeading icon={Sliders} eyebrow="Ingestion pipeline" title="Format & compression" />
            <div className="form-stack">
              <label className="field">
                <span>Default saved file format</span>
                <select
                  value={props.autoConvertFormat}
                  onChange={(e) =>
                    props.setAutoConvertFormat(e.target.value as 'original' | 'webp' | 'avif' | 'jpeg' | 'png')
                  }
                >
                  <option value="webp">WebP (.webp — default for all new uploads)</option>
                  <option value="avif">AVIF (.avif — maximum compression)</option>
                  <option value="jpeg">JPEG (.jpg — universal compatibility)</option>
                  <option value="png">PNG (.png — lossless graphics)</option>
                  <option value="original">Keep original format</option>
                </select>
                <small>All newly uploaded PNG, JPEG, and other images automatically convert and save as .webp by default.</small>
              </label>
              <label className="field">
                <span>
                  Compression quality <em>({props.compressionQuality}%)</em>
                </span>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={props.compressionQuality}
                  onChange={(e) => props.setCompressionQuality(Number(e.target.value))}
                  disabled={props.lossless}
                />
              </label>
              <ToggleRow
                title="Lossless encoding"
                description="Preserve pixel-exact fidelity when converting to WebP, AVIF, or PNG."
                checked={props.lossless}
                onChange={props.setLossless}
              />
            </div>
          </section>

          <section className="panel settings-panel settings-wide">
            <PanelHeading icon={FileImage} eyebrow="Dimensions & privacy" title="Resolution caps, EXIF & variants" />
            <div className="form-stack">
              <div className="field-grid-2">
                <label className="field">
                  <span>Max width (px)</span>
                  <input
                    type="number"
                    min={64}
                    max={8192}
                    value={props.maxWidth || ''}
                    onChange={(e) => {
                      const v = e.target.value
                      props.setMaxWidth(v === '' ? 0 : Number(v))
                    }}
                    onBlur={() => {
                      if (!props.maxWidth || props.maxWidth < 64) props.setMaxWidth(64)
                      else if (props.maxWidth > 8192) props.setMaxWidth(8192)
                    }}
                  />
                </label>
                <label className="field">
                  <span>Max height (px)</span>
                  <input
                    type="number"
                    min={64}
                    max={8192}
                    value={props.maxHeight || ''}
                    onChange={(e) => {
                      const v = e.target.value
                      props.setMaxHeight(v === '' ? 0 : Number(v))
                    }}
                    onBlur={() => {
                      if (!props.maxHeight || props.maxHeight < 64) props.setMaxHeight(64)
                      else if (props.maxHeight > 8192) props.setMaxHeight(8192)
                    }}
                  />
                </label>
              </div>
              <ToggleRow
                title="Strip EXIF & GPS metadata"
                description="Auto-orient and strip camera, location, and PII metadata before saving."
                checked={props.stripExif}
                onChange={props.setStripExif}
              />
              <ToggleRow
                title="Generate responsive variants"
                description="Serve thumb (320w) and medium (800w) on demand from the single stored image without saving extra copies."
                checked={props.generateVariants}
                onChange={props.setGenerateVariants}
              />
            </div>
          </section>
        </div>
      )}

      {props.activeTab === 'delivery' && (() => {
        const isCdnActive = Boolean(props.effectiveCdnBaseUrl)
        const computedCacheControl =
          props.effectiveCacheControl ||
          (props.requireSignedUrls
            ? `private, max-age=${Math.min(props.cacheControlTtlSeconds, props.urlTtlSeconds)}`
            : props.cacheMode === 'immutable'
              ? `public, max-age=${props.cacheControlTtlSeconds}, immutable`
              : `public, max-age=3600, s-maxage=${Math.max(props.cacheControlTtlSeconds, 86400)}`)
        const keyPattern = `${props.organization.id}/<image_id>-<hash8>.webp`
        const resolvedBase = API_BASE_URL || (typeof window !== 'undefined' ? window.location.origin : 'https://api.denivapx.com')
        const telemetryEndpoint = `${resolvedBase}/v1/telemetry/edge`
        const originPullPath = `${resolvedBase}/v1/cdn/{object_key}`
        const cdnHostname = props.effectiveCdnBaseUrl ? props.effectiveCdnBaseUrl.replace(/^https?:\/\//, '') : 'cdn.example.com'
        const edgeRuleSpec = `Hostname:          ${cdnHostname}
Path match:        /${props.organization.id}/*
Origin pull URL:   ${originPullPath}
Cache eligibility: Eligible for cache
Edge TTL:          Respect origin (${computedCacheControl})
Browser TTL:       Respect origin
Telemetry POST:    ${telemetryEndpoint}`

        return (
          <>
            <div className={`cdn-status-banner ${isCdnActive ? 'active' : 'fallback'}`}>
              <div className="cdn-status-main">
                {isCdnActive ? (
                  <CheckCircle2 size={18} className="cdn-status-icon" />
                ) : (
                  <AlertTriangle size={18} className="cdn-status-icon" />
                )}
                <div className="cdn-status-copy">
                  <div className="cdn-status-title">
                    <span className="cdn-status-pill">{isCdnActive ? 'CDN ACTIVE' : 'ORIGIN FALLBACK'}</span>
                    <strong>
                      {isCdnActive
                        ? props.cdnSource === 'workspace_custom_domain'
                          ? 'Serving via workspace custom CDN domain'
                          : 'Serving via server DVX_CDN_BASE_URL'
                        : 'No live CDN domain is configured yet'}
                    </strong>
                  </div>
                  <p>
                    {isCdnActive
                      ? `Delivered image URLs point to ${props.effectiveCdnBaseUrl}/<object_key> with Cache-Control headers applied.`
                      : 'Images currently serve from the origin route (/v1/images/:id/file). Add a Custom CDN domain URL below or set DVX_CDN_BASE_URL on the server to activate edge URLs.'}
                  </p>
                </div>
              </div>
              {isCdnActive && props.effectiveCdnBaseUrl && (
                <button
                  type="button"
                  className="copy-field-btn"
                  style={{ height: 34 }}
                  onClick={() => void props.copyText(props.effectiveCdnBaseUrl!, 'Active CDN URL copied.')}
                >
                  <Copy size={12} /> Copy CDN URL
                </button>
              )}
            </div>

            <div className="cdn-status-meta">
              <div className="cdn-meta-tile">
                <span>Server DVX_CDN_BASE_URL</span>
                <strong className={props.cdnEnvConfigured ? 'is-ok' : 'is-warn'}>
                  {props.cdnEnvConfigured ? 'Configured' : 'Not set in env'}
                </strong>
              </div>
              <div className="cdn-meta-tile">
                <span>Server DVX_EDGE_TELEMETRY_SECRET</span>
                <strong className={props.hasEdgeTelemetrySecret ? 'is-ok' : 'is-warn'}>
                  {props.hasEdgeTelemetrySecret ? 'Configured (X-DVX-Edge-Secret)' : 'Not set (uses Bearer key)'}
                </strong>
              </div>
              <div className="cdn-meta-tile">
                <span>Effective delivery mode</span>
                <strong className={isCdnActive ? 'is-ok' : 'is-warn'}>
                  {props.cdnSource === 'workspace_custom_domain'
                    ? 'Workspace domain'
                    : props.cdnSource === 'server_env'
                      ? 'Server env CDN'
                      : 'Origin fallback'}
                </strong>
              </div>
            </div>

            <div className="settings-grid">
              <section className="panel settings-panel">
                <PanelHeading icon={Globe} eyebrow="Edge delivery" title="Custom domain & Cache-Control" />
                <div className="form-stack">
                  <label className="field">
                    <span>Custom CDN domain URL</span>
                    <input
                      type="url"
                      placeholder="https://cdn.example.com"
                      value={props.customDomain}
                      onChange={(e) => props.setCustomDomain(e.target.value)}
                    />
                    <small>Attach an HTTPS edge domain to serve immutable object keys directly from cache.</small>
                  </label>
                  {isR2DevDomain && (
                    <div className="cdn-mode-banner" role="alert">
                      <AlertTriangle size={14} />
                      <span>
                        <b>r2.dev development URL detected.</b> Public <code>r2.dev</code> URLs are rate-limited and do not
                        provide production CDN edge caching. Connect a custom domain (e.g.{' '}
                        <code>https://cdn.yourdomain.com</code>) for full edge cache offloading.
                      </span>
                    </div>
                  )}
                  {hasProductionCdnDomain && (
                    <div className="cdn-mode-banner optimal">
                      <CheckCircle2 size={14} />
                      <span>
                        <b>Custom Domain CDN active ({customDomainHost}).</b> Versioned public URLs emit{' '}
                        <code>{computedCacheControl}</code> headers.
                      </span>
                    </div>
                  )}
                  <label className="field">
                    <span>Cache strategy</span>
                    <select
                      value={props.cacheMode}
                      onChange={(e) => {
                        const next = e.target.value as 'immutable' | 'revalidate'
                        props.setCacheMode(next)
                        if (next === 'immutable' && props.cacheControlTtlSeconds < 86400) {
                          props.setCacheControlTtlSeconds(31536000)
                        } else if (next === 'revalidate' && props.cacheControlTtlSeconds === 31536000) {
                          props.setCacheControlTtlSeconds(86400)
                        }
                      }}
                    >
                      <option value="immutable">Immutable (unique hash keys, 1-year edge + browser cache)</option>
                      <option value="revalidate">Revalidate (1h browser, configurable edge s-maxage)</option>
                    </select>
                    <small>
                      Immutable mode rotates <code>object_key</code> on replace/re-optimize so stale assets never serve.
                    </small>
                  </label>
                  <label className="field">
                    <span>Default Cache-Control / Edge TTL</span>
                    <select
                      value={props.cacheControlTtlSeconds}
                      onChange={(e) => props.setCacheControlTtlSeconds(Number(e.target.value))}
                    >
                      <option value={31536000}>1 year immutable (31536000s — recommended)</option>
                      <option value={2592000}>30 days (2592000s)</option>
                      <option value={604800}>7 days (604800s)</option>
                      <option value={86400}>24 hours (86400s)</option>
                      <option value={3600}>1 hour (3600s)</option>
                    </select>
                    <small>
                      Active header: <code>{computedCacheControl}</code>. Private signed URLs always emit{' '}
                      <code>private</code> + <code>CDN-Cache-Control: no-store</code>.
                    </small>
                  </label>
                </div>
              </section>

              <section className="panel settings-panel">
                <PanelHeading icon={ShieldCheck} eyebrow="Access security" title="Signed URLs & origin protection" />
                <div className="form-stack">
                  <ToggleRow
                    title="Require signed URLs (private assets)"
                    description="Require valid HMAC exp/sig tokens or workspace bearer auth on /v1/images/:id/file and /v1/cdn/:key."
                    checked={props.requireSignedUrls}
                    onChange={props.setRequireSignedUrls}
                  />
                  <label className="field">
                    <span>Signed URL expiration TTL</span>
                    <select
                      value={props.urlTtlSeconds}
                      onChange={(e) => props.setUrlTtlSeconds(Number(e.target.value))}
                      disabled={!props.requireSignedUrls}
                    >
                      <option value={300}>5 minutes (300s)</option>
                      <option value={3600}>1 hour (3600s)</option>
                      <option value={86400}>24 hours (86400s)</option>
                      <option value={604800}>7 days (604800s)</option>
                    </select>
                  </label>
                  <ToggleRow
                    title="Enforce CORS & hotlink allowlist"
                    description="Reject disallowed Origin or Referer requests with DVX_ORIGIN_FORBIDDEN (403)."
                    checked={props.enforceOriginAllowlist}
                    onChange={props.setEnforceOriginAllowlist}
                  />
                  <label className="field">
                    <span>Allowed origins (one HTTPS/HTTP origin per line)</span>
                    <textarea
                      rows={3}
                      placeholder={'https://app.example.com\nhttps://www.example.com'}
                      value={props.allowedOriginsText}
                      onChange={(e) => props.setAllowedOriginsText(e.target.value)}
                    />
                  </label>
                </div>
              </section>

              <section className="panel settings-panel settings-wide">
                <PanelHeading icon={Code2} eyebrow="Edge cache setup" title="Cache rule & telemetry integration" />
                <div className="form-stack">
                  <div className="field-grid-2">
                    <label className="field">
                      <span>Immutable object key pattern</span>
                      <div className="copy-field-row">
                        <input readOnly value={keyPattern} />
                        <button
                          type="button"
                          className="copy-field-btn"
                          onClick={() => void props.copyText(keyPattern, 'Object key pattern copied.')}
                        >
                          <Copy size={12} /> Copy
                        </button>
                      </div>
                      <small>Variants append _thumb or _medium before the file extension.</small>
                    </label>
                    <label className="field">
                      <span>Edge telemetry endpoint</span>
                      <div className="copy-field-row">
                        <input readOnly value={telemetryEndpoint} />
                        <button
                          type="button"
                          className="copy-field-btn"
                          onClick={() => void props.copyText(telemetryEndpoint, 'Telemetry endpoint copied.')}
                        >
                          <Copy size={12} /> Copy
                        </button>
                      </div>
                      <small>
                        Send HIT/MISS batches with{' '}
                        {props.hasEdgeTelemetrySecret ? 'X-DVX-Edge-Secret (configured)' : 'a workspace Bearer API key'}.
                      </small>
                    </label>
                  </div>
                  <div className="field-grid-2">
                    <label className="field">
                      <span>CDN origin pull path</span>
                      <div className="copy-field-row">
                        <input readOnly value={originPullPath} />
                        <button
                          type="button"
                          className="copy-field-btn"
                          onClick={() => void props.copyText(originPullPath, 'Origin pull path copied.')}
                        >
                          <Copy size={12} /> Copy
                        </button>
                      </div>
                      <small>Point your edge cache rule at this origin path with Respect origin TTL.</small>
                    </label>
                    <label className="field">
                      <span>Emitted Cache-Control header</span>
                      <div className="copy-field-row">
                        <input readOnly value={computedCacheControl} />
                        <button
                          type="button"
                          className="copy-field-btn"
                          onClick={() => void props.copyText(computedCacheControl, 'Cache-Control header copied.')}
                        >
                          <Copy size={12} /> Copy
                        </button>
                      </div>
                      <small>Edge cache HITs are billed $0.00 and do not increment Class B origin read_ops.</small>
                    </label>
                  </div>
                  <div className="edge-rule-box">
                    <div className="code-topline">
                      <span>Edge Cache Rule Specification</span>
                      <button
                        type="button"
                        className="code-copy"
                        onClick={() => void props.copyText(edgeRuleSpec, 'Edge cache rule spec copied.')}
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                    <pre>
                      <code>{edgeRuleSpec}</code>
                    </pre>
                  </div>
                </div>
              </section>
            </div>
          </>
        )
      })()}

      {props.activeTab === 'storage' && (
        <div className="settings-grid">
          <section className="panel settings-panel">
            <PanelHeading icon={Database} eyebrow="Storage engine" title="DVX storage driver" />
            <div className="form-stack">
              <label className="field">
                <span>Active storage driver</span>
                <select
                  value={props.storageDriver}
                  onChange={(e) => props.setStorageDriver(e.target.value as DvxStorageDriver)}
                >
                  <option value="DVX_OBJECT_STORE">DVX_OBJECT_STORE (Managed Object Store)</option>
                  <option value="DVX_LOCAL_FS">DVX_LOCAL_FS (Local Filesystem)</option>
                </select>
              </label>
              {props.storageDriver === 'DVX_OBJECT_STORE' && (
                <>
                  <label className="field">
                    <span>Object store endpoint URL</span>
                    <input
                      type="url"
                      placeholder="https://store.example.com"
                      value={props.objectStoreEndpoint}
                      onChange={(e) => props.setObjectStoreEndpoint(e.target.value)}
                    />
                  </label>
                  <div className="field-grid-2">
                    <label className="field">
                      <span>Bucket name</span>
                      <input
                        placeholder="dvx-media-prod"
                        value={props.objectStoreBucket}
                        onChange={(e) => props.setObjectStoreBucket(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>Region</span>
                      <input
                        placeholder="auto"
                        value={props.objectStoreRegion}
                        onChange={(e) => props.setObjectStoreRegion(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="field-grid-2">
                    <label className="field">
                      <span>
                        Access key ID {props.hasObjectStoreCredentials ? <em>(configured)</em> : null}
                      </span>
                      <input
                        type="password"
                        placeholder={props.hasObjectStoreCredentials ? '••••••••' : 'Enter access key'}
                        value={props.objectStoreAccessKey}
                        onChange={(e) => props.setObjectStoreAccessKey(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>Secret key</span>
                      <input
                        type="password"
                        placeholder={props.hasObjectStoreCredentials ? '••••••••' : 'Enter secret key'}
                        value={props.objectStoreSecretKey}
                        onChange={(e) => props.setObjectStoreSecretKey(e.target.value)}
                      />
                    </label>
                  </div>
                </>
              )}
            </div>
          </section>

          <section className="panel settings-panel">
            <PanelHeading icon={Activity} eyebrow="Lifecycle & alerts" title="Retention & spend caps" />
            <div className="form-stack">
              <label className="field">
                <span>Auto-expiration retention</span>
                <select value={props.retentionDays} onChange={(e) => props.setRetentionDays(e.target.value)}>
                  <option value="">Never expire (keep indefinitely)</option>
                  <option value="7">7 days</option>
                  <option value="30">30 days</option>
                  <option value="90">90 days</option>
                  <option value="365">365 days</option>
                </select>
              </label>
              <label className="field">
                <span>Capacity enforcement policy</span>
                <select
                  value={props.capacityPolicy}
                  onChange={(e) => props.setCapacityPolicy(e.target.value as 'block' | 'prune_oldest')}
                >
                  <option value="block">Block uploads (DVX_QUOTA_EXCEEDED)</option>
                  <option value="prune_oldest">Auto-prune oldest assets</option>
                </select>
              </label>
              <div className="field-grid-2">
                <label className="field">
                  <span>Monthly spend cap (USD)</span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    step="0.5"
                    value={props.monthlySpendCapUsd}
                    onChange={(e) => props.setMonthlySpendCapUsd(Number(e.target.value))}
                  />
                  <small>Triggers DVX_SPEND_CAP_REACHED when exceeded.</small>
                </label>
                <label className="field">
                  <span>Usage alert threshold (%)</span>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={props.alertThresholdPct}
                    onChange={(e) => props.setAlertThresholdPct(Number(e.target.value))}
                  />
                </label>
              </div>
              <div className="field-grid-2">
                <label className="field">
                  <span>Monthly Class A write_ops allowance</span>
                  <input
                    type="number"
                    min={1000}
                    value={props.monthlyWriteOpsLimit}
                    onChange={(e) => props.setMonthlyWriteOpsLimit(Number(e.target.value))}
                  />
                </label>
                <label className="field">
                  <span>Monthly Class B read_ops allowance</span>
                  <input
                    type="number"
                    min={10000}
                    value={props.monthlyReadOpsLimit}
                    onChange={(e) => props.setMonthlyReadOpsLimit(Number(e.target.value))}
                  />
                </label>
              </div>
            </div>
          </section>

          <section className="panel settings-panel settings-wide">
            <PanelHeading
              icon={HardDrive}
              eyebrow="Capacity policy"
              title="Allocated storage quota"
              action={<span className="setting-value">{storageGigabytes} GB</span>}
            />
            <div className="range-wrap">
              <input
                type="range"
                min="1"
                max="50"
                value={storageGigabytes}
                onChange={(event) => props.setStorageLimitBytes(Number(event.target.value) * 1024 ** 3)}
              />
              <div className="range-labels">
                <span>1 GB</span>
                <span>50 GB</span>
              </div>
            </div>
            <div className="capacity-breakdown">
              <div>
                <span>Current usage</span>
                <strong>{formatBytes(props.usedBytes)}</strong>
              </div>
              <div>
                <span>Remaining</span>
                <strong>{formatBytes(Math.max(props.storageLimitBytes - props.usedBytes, 0))}</strong>
              </div>
              <div>
                <span>Allocated limit</span>
                <strong className="metric-accent">{formatBytes(props.storageLimitBytes)}</strong>
              </div>
            </div>
            <div style={{ padding: '0 20px 18px' }}>
              <div className="dvx-progress-track">
                <div
                  className="dvx-progress-fill"
                  style={{
                    width: `${
                      props.storageLimitBytes > 0
                        ? Math.min(100, (props.usedBytes / props.storageLimitBytes) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          </section>
        </div>
      )}

      {props.activeTab === 'webhooks' && (
        <div className="settings-grid">
          <section className="panel settings-panel settings-wide">
            <PanelHeading icon={Bell} eyebrow="Event notifications" title="Webhook endpoint & subscriptions" />
            <div className="form-stack">
              <div className="field-grid-2">
                <label className="field">
                  <span>Webhook URL</span>
                  <input
                    type="url"
                    placeholder="https://api.example.com/webhooks/denivapx"
                    value={props.webhookUrl}
                    onChange={(e) => props.setWebhookUrl(e.target.value)}
                  />
                  <small>Protected against private and loopback SSRF targets.</small>
                </label>
                <label className="field">
                  <span>
                    HMAC signing secret {props.hasWebhookSecret ? <em>(configured)</em> : null}
                  </span>
                  <input
                    type="password"
                    placeholder={props.hasWebhookSecret ? '••••••••' : 'Optional X-DVX-Signature secret'}
                    value={props.webhookSecret}
                    onChange={(e) => props.setWebhookSecret(e.target.value)}
                  />
                </label>
              </div>
              <div className="field">
                <span>Subscribed events</span>
                <div className="checkbox-grid">
                  {(
                    [
                      'image.uploaded',
                      'image.deleted',
                      'storage.threshold_reached',
                      'workspace.updated',
                    ] as WebhookEventType[]
                  ).map((ev) => (
                    <label key={ev} className="checkbox-item">
                      <input
                        type="checkbox"
                        checked={props.webhookEvents.includes(ev)}
                        onChange={() => toggleWebhookEvent(ev)}
                      />
                      <span>{ev}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section className="panel settings-panel settings-wide">
            <PanelHeading icon={Activity} eyebrow="Delivery log" title="Recent webhook dispatches" />
            {props.webhookDeliveries.length ? (
              <div className="request-table">
                <div className="audit-head">
                  <span>Event</span>
                  <span>Target</span>
                  <span>Status</span>
                  <span>When</span>
                </div>
                {props.webhookDeliveries.map((item) => (
                  <div className="audit-row" key={item.id}>
                    <code>{item.event}</code>
                    <span>{item.target_url}</span>
                    <span>
                      {item.status}
                      {item.status_code ? ` (${item.status_code})` : ''}
                    </span>
                    <span>{formatAgo(item.created_at)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-state" style={{ padding: 24 }}>
                No webhook deliveries recorded yet.
              </div>
            )}
          </section>
        </div>
      )}

      {props.activeTab === 'governance' && (
        <div className="settings-grid">
          <section className="panel settings-panel settings-wide">
            <PanelHeading
              icon={Building2}
              eyebrow="Organization profile"
              title="Workspace identity"
              action={
                <button className="button button-dark" disabled={props.saving} onClick={props.saveProfile}>
                  {props.saving ? 'Saving…' : 'Update profile'}
                </button>
              }
            />
            <div className="form-stack">
              <div className="field-grid-2">
                <label className="field">
                  <span>Organization name</span>
                  <input value={props.profileName} onChange={(e) => props.setProfileName(e.target.value)} />
                </label>
                <label className="field">
                  <span>Workspace badge tint</span>
                  <select value={props.profileColor} onChange={(e) => props.setProfileColor(e.target.value)}>
                    <option value="#d8dedb">Sage Mist (#d8dedb)</option>
                    <option value="#c4c8c9">Slate Gray (#c4c8c9)</option>
                    <option value="#d5e2ea">Steel Blue (#d5e2ea)</option>
                    <option value="#e6dfd3">Sandstone (#e6dfd3)</option>
                  </select>
                </label>
              </div>
            </div>
          </section>

          <section className="panel settings-panel settings-wide">
            <PanelHeading icon={History} eyebrow="Immutable governance" title="Workspace audit log" />
            {props.auditLogs.length ? (
              <div>
                <div className="audit-head">
                  <span>Actor</span>
                  <span>Action</span>
                  <span>Summary</span>
                  <span>When</span>
                </div>
                {props.auditLogs.map((entry) => (
                  <div className="audit-row" key={entry.id}>
                    <span>
                      <strong>{entry.actor_email}</strong> ({entry.actor_role})
                    </span>
                    <code>{entry.action}</code>
                    <span>{entry.summary}</span>
                    <span>{formatAgo(entry.created_at)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-state" style={{ padding: 24 }}>
                No audit events recorded yet.
              </div>
            )}
          </section>

          <section className="panel danger-panel settings-wide">
            <PanelHeading icon={AlertTriangle} eyebrow="Irreversible actions" title="Danger Zone" />
            <div className="danger-zone-row">
              <div className="danger-zone-copy">
                <strong>Purge all workspace images</strong>
                <span>
                  Permanently remove every image and generated variant stored in {props.organization.name}. Type{' '}
                  <code>PURGE</code> to confirm.
                </span>
              </div>
              <div className="danger-zone-action">
                <input
                  placeholder="Type PURGE"
                  value={props.purgeConfirmInput}
                  onChange={(e) => props.setPurgeConfirmInput(e.target.value)}
                />
                <button
                  className="button button-danger"
                  disabled={props.saving || props.purgeConfirmInput !== 'PURGE'}
                  onClick={props.purgeImages}
                >
                  Purge images
                </button>
              </div>
            </div>
            <div className="danger-zone-row">
              <div className="danger-zone-copy">
                <strong>Delete organization workspace</strong>
                <span>
                  Delete {props.organization.name}, revoke all API keys, and remove all assets. Type{' '}
                  <code>{props.organization.name}</code> to confirm.
                </span>
              </div>
              <div className="danger-zone-action">
                <input
                  placeholder={props.organization.name}
                  value={props.deleteOrgConfirmInput}
                  onChange={(e) => props.setDeleteOrgConfirmInput(e.target.value)}
                />
                <button
                  className="button button-danger"
                  disabled={props.saving || props.deleteOrgConfirmInput !== props.organization.name}
                  onClick={props.deleteOrganization}
                >
                  Delete workspace
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
      {props.activeTab !== 'governance' && (
        <div className={`settings-save-bar ${props.settingsDirty ? 'dirty' : ''}`}>
          <div className="settings-save-status">
            {props.settingsDirty ? (
              <>
                <span className="unsaved-pill">Unsaved changes</span>
                <span>Save settings so uploads and persistence reflect your updates.</span>
              </>
            ) : (
              <span>
                Settings persisted · Format: <b>{(props.autoConvertFormat || 'webp')?.toUpperCase()}</b> · Quality:{' '}
                <b>{props.lossless ? 'Lossless' : `${props.compressionQuality}%`}</b> · Max:{' '}
                <b>{props.maxWidth}×{props.maxHeight}px</b>
              </span>
            )}
          </div>
          <div className="settings-save-actions">
            {props.imageCount > 0 && props.activeTab === 'optimization' && (
              <button
                type="button"
                className="button button-light"
                disabled={props.reoptimizing || props.saving}
                onClick={props.saveAndReoptimize}
              >
                <RefreshCw size={14} className={props.reoptimizing ? 'spin-icon' : ''} />{' '}
                {props.reoptimizing
                  ? `Converting ${props.imageCount} image${props.imageCount === 1 ? '' : 's'}…`
                  : `Save & convert ${props.imageCount} existing image${props.imageCount === 1 ? '' : 's'}`}
              </button>
            )}
            <button
              type="button"
              className={`button ${props.settingsDirty ? 'button-accent' : 'button-dark'}`}
              disabled={props.saving || props.reoptimizing}
              onClick={props.saveSettings}
            >
              {props.saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      )}
    </>
  )
}

function ImagePreviewModal({
  image,
  close,
  copyText,
  onDelete,
}: {
  image: ImageRecord
  close: () => void
  copyText: (value: string, message: string) => void
  onDelete: (image: ImageRecord) => Promise<void> | void
}) {
  const [selectedVariant, setSelectedVariant] = useState<'original' | 'thumb' | 'medium'>('original')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleting) close()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [close, deleting])

  const activeVariantObj =
    selectedVariant === 'original' ? null : image.variants?.find((v) => v.name === selectedVariant) ?? null
  const displayUrl = activeVariantObj ? activeVariantObj.url : image.url
  const displayWidth = activeVariantObj ? activeVariantObj.width : image.width
  const displayHeight = activeVariantObj ? activeVariantObj.height : image.height
  const displaySize = activeVariantObj ? activeVariantObj.size_bytes : image.size_bytes
  const displayType = activeVariantObj ? activeVariantObj.content_type : image.content_type
  const downloadUrl = `${displayUrl}${displayUrl.includes('?') ? '&' : '?'}download=1`

  const handleDeleteClick = async () => {
    if (!confirmingDelete) {
      setConfirmingDelete(true)
      return
    }
    setDeleting(true)
    try {
      await onDelete(image)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div
      className="modal-backdrop centered"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !deleting) close()
      }}
    >
      <section className="image-preview-modal" role="dialog" aria-modal="true" aria-labelledby="preview-image-title">
        <div className="image-preview-stage">
          <img src={displayUrl} alt={image.title || image.filename} />
        </div>
        <div className="image-preview-sidebar">
          <div className="drawer-header">
            <div>
              <div className="eyebrow">Asset preview</div>
              <h2 id="preview-image-title" className="preview-modal-title">
                {image.filename}
              </h2>
            </div>
            <button type="button" className="icon-button" aria-label="Close image preview" onClick={close} disabled={deleting}>
              <X size={18} />
            </button>
          </div>

          {image.variants && image.variants.length > 0 && (
            <div className="preview-variants" role="group" aria-label="Image variant selector">
              <button
                type="button"
                className={`preview-variant-btn ${selectedVariant === 'original' ? 'active' : ''}`}
                onClick={() => setSelectedVariant('original')}
              >
                Original
              </button>
              {image.variants.map((variant) => (
                <button
                  key={variant.name}
                  type="button"
                  className={`preview-variant-btn ${selectedVariant === variant.name ? 'active' : ''}`}
                  onClick={() => setSelectedVariant(variant.name)}
                >
                  {variant.name} ({variant.width}w)
                </button>
              ))}
            </div>
          )}

          <div className="image-preview-meta">
            <div className="preview-meta-row">
              <span>Format</span>
              <strong>{displayType}</strong>
            </div>
            <div className="preview-meta-row">
              <span>Dimensions</span>
              <strong>{displayWidth && displayHeight ? `${displayWidth} × ${displayHeight} px` : '—'}</strong>
            </div>
            <div className="preview-meta-row">
              <span>Optimized size</span>
              <strong className="accent">
                {activeVariantObj && displaySize === 0 ? 'On-demand' : formatBytes(displaySize)}
              </strong>
            </div>
            {image.original_size_bytes ? (
              <div className="preview-meta-row">
                <span>Original size</span>
                <strong>
                  {formatBytes(image.original_size_bytes)}
                  {image.savings_pct && image.savings_pct > 0 ? ` (-${image.savings_pct}%)` : ''}
                </strong>
              </div>
            ) : null}
            <div className="preview-meta-row">
              <span>Metadata</span>
              <strong>{image.exif_stripped ? 'EXIF stripped' : 'EXIF preserved'}</strong>
            </div>
            <div className="preview-meta-row">
              <span>Uploaded</span>
              <strong>{formatDate(image.created_at)}</strong>
            </div>
          </div>

          <div className="preview-actions">
            <button
              type="button"
              className="button button-accent button-full"
              onClick={() => void copyText(displayUrl, 'Delivery URL copied.')}
            >
              <Copy size={14} /> Copy delivery URL
            </button>
            <a className="button button-light button-full" href={downloadUrl} download={image.filename}>
              <Download size={14} /> Download file
            </a>
            <button
              type="button"
              className="button button-danger button-full"
              disabled={deleting}
              onClick={() => void handleDeleteClick()}
            >
              <Trash2 size={14} />{' '}
              {deleting ? 'Deleting…' : confirmingDelete ? 'Confirm permanent delete' : 'Delete image'}
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}

function UploadModal({
  selectedFiles,
  uploadTitle,
  uploadDescription,
  maxUploadBytes,
  autoConvertFormat,
  compressionQuality,
  maxWidth,
  maxHeight,
  stripExif,
  allowedExtensions,
  setUploadTitle,
  setUploadDescription,
  handleFiles,
  submitUpload,
  close,
  saving,
}: {
  selectedFiles: File[]
  uploadTitle: string
  uploadDescription: string
  maxUploadBytes: number
  autoConvertFormat: string
  compressionQuality: number
  maxWidth: number
  maxHeight: number
  stripExif: boolean
  allowedExtensions: string[]
  setUploadTitle: (value: string) => void
  setUploadDescription: (value: string) => void
  handleFiles: (files?: FileList | File[]) => void
  submitUpload: () => void
  close: () => void
  saving: boolean
}) {
  const hasFiles = selectedFiles.length > 0
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) close()
      }}
    >
      <section className="upload-drawer" role="dialog" aria-modal="true" aria-labelledby="upload-title">
        <div className="drawer-header">
          <div>
            <div className="eyebrow">New assets</div>
            <h2 id="upload-title">Upload images</h2>
          </div>
          <button className="icon-button" aria-label="Close upload dialog" onClick={close} disabled={saving}>
            <X size={18} />
          </button>
        </div>
        <label className={`dropzone ${hasFiles ? 'has-file' : ''}`}>
          <input
            type="file"
            multiple
            accept={allowedExtensions.map((extension) => `.${extension}`).join(',')}
            onChange={(event) => handleFiles(event.target.files ?? undefined)}
          />
          <div className="dropzone-icon">
            <Upload size={22} />
          </div>
          <strong>
            {hasFiles
              ? `${selectedFiles.length} image${selectedFiles.length === 1 ? '' : 's'} selected`
              : 'Choose image files'}
          </strong>
          <span>
            {hasFiles
              ? selectedFiles.map((file) => file.name).join(', ')
              : `${allowedExtensions.map((extension) => extension?.toUpperCase()).join(', ')} up to ${formatBytes(maxUploadBytes)} each`}
          </span>
          <span className="dropzone-action">Browse files</span>
        </label>
        <div className="form-stack drawer-fields">
          <label className="field">
            <span>
              Title <em>optional · applied to all selected images</em>
            </span>
            <input
              value={uploadTitle}
              onChange={(event) => setUploadTitle(event.target.value)}
              placeholder="Image title"
            />
          </label>
          <label className="field">
            <span>
              Description <em>optional · applied to all selected images</em>
            </span>
            <textarea
              value={uploadDescription}
              onChange={(event) => setUploadDescription(event.target.value)}
              rows={3}
            />
          </label>
        </div>
        <div className="drawer-response">
          <div className="response-icon">
            <Database size={16} />
          </div>
          <div>
            <strong>Optimization pipeline active</strong>
            <span>
              Format: {(autoConvertFormat || 'webp')?.toUpperCase()} · Quality: {compressionQuality}% · Max: {maxWidth}×{maxHeight}px ·{' '}
              {stripExif ? 'EXIF stripped' : 'EXIF preserved'}
            </span>
          </div>
        </div>
        <div className="drawer-actions">
          <button className="button button-light" disabled={saving} onClick={close}>
            Cancel
          </button>
          <button className="button button-accent" disabled={saving || !hasFiles} onClick={submitUpload}>
            <Upload size={16} /> {saving ? 'Optimizing…' : `Upload ${selectedFiles.length || ''} image${selectedFiles.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </section>
    </div>
  )
}

function OrganizationModal({
  name,
  setName,
  close,
  submit,
  saving,
}: {
  name: string
  setName: (value: string) => void
  close: () => void
  submit: (event: FormEvent<HTMLFormElement>) => void
  saving: boolean
}) {
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <form
        className="small-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="organization-title"
        onSubmit={submit}
      >
        <div className="drawer-header">
          <div>
            <div className="eyebrow">New organization</div>
            <h2 id="organization-title">Create workspace</h2>
          </div>
          <button className="icon-button" type="button" aria-label="Close dialog" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <label className="field">
          <span>Organization name</span>
          <input
            autoFocus
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Company or team name"
          />
        </label>
        <div className="drawer-actions">
          <button className="button button-light" type="button" onClick={close}>
            Cancel
          </button>
          <button className="button button-dark" type="submit" disabled={saving || !name.trim()}>
            {saving ? 'Creating…' : 'Create organization'}
          </button>
        </div>
      </form>
    </div>
  )
}

function SignOutConfirmModal({
  email,
  close,
  confirm,
  signingOut,
}: {
  email: string
  close: () => void
  confirm: () => void
  signingOut: boolean
}) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !signingOut) close()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [close, signingOut])

  return (
    <div
      className="modal-backdrop centered"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !signingOut) close()
      }}
    >
      <section className="small-modal" role="dialog" aria-modal="true" aria-labelledby="sign-out-title">
        <div className="drawer-header">
          <div>
            <div className="eyebrow">Confirm sign out</div>
            <h2 id="sign-out-title">Sign out of Denivapx?</h2>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label="Close dialog"
            onClick={close}
            disabled={signingOut}
          >
            <X size={18} />
          </button>
        </div>
        <p style={{ margin: '0 0 20px', fontSize: 13, lineHeight: 1.55, color: 'var(--muted)' }}>
          Are you sure you want to sign out of <strong>{email}</strong>? You will need to sign in again to access your
          workspace.
        </p>
        <div className="drawer-actions" style={{ marginTop: 0 }}>
          <button className="button button-light" type="button" onClick={close} disabled={signingOut}>
            Cancel
          </button>
          <button className="button button-danger" type="button" onClick={confirm} disabled={signingOut}>
            <LogOut size={15} /> {signingOut ? 'Signing out…' : 'Yes, sign out'}
          </button>
        </div>
      </section>
    </div>
  )
}

export default App
