'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Database,
  FileImage,
  HardDrive,
  KeyRound,
  LockKeyhole,
  LogOut,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  Upload,
  UserRound,
  X,
} from 'lucide-react'

import { API_BASE_URL } from '../lib/api'

type View = 'overview' | 'images' | 'api-access' | 'settings' | 'organizations' | 'org-detail'
type DashboardUser = { id: string; email: string; name: string; role: 'admin' | 'organization' }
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
}
type ImageRecord = {
  id: string
  filename: string
  title: string | null
  description: string | null
  content_type: string
  size_bytes: number
  url: string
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
type WorkspaceSettings = {
  filename_strategy: 'title' | 'id'
  max_upload_bytes: number
  storage_limit_bytes: number
  provider: string
  allowed_extensions: string[]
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
  metrics: {
    image_count: number
    storage_bytes: number
    active_api_keys: number
    requests_30d: number
  }
  recent_requests: RequestRecord[]
  one_time_key: string | null
}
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
      const body = await response.json() as { detail?: string; message?: string }
      message = body.detail || body.message || message
    } catch {
      message = response.statusText || message
    }
    throw new Error(message)
  }
  if (response.status === 204) return undefined as T
  return await response.json() as T
}

function App({ user }: DashboardProps) {
  const [activeView, setActiveView] = useState<View>('overview')
  const [activeOrgId, setActiveOrgId] = useState('')
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [organizationModalOpen, setOrganizationModalOpen] = useState(false)
  const [newOrganizationName, setNewOrganizationName] = useState('')
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadDescription, setUploadDescription] = useState('')
  const [oneTimeKey, setOneTimeKey] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [saving, setSaving] = useState(false)
  const [filenameStrategy, setFilenameStrategy] = useState<'title' | 'id'>('title')
  const [maxUploadBytes, setMaxUploadBytes] = useState(10 * 1024 * 1024)
  const [storageLimitBytes, setStorageLimitBytes] = useState(5 * 1024 ** 3)
  const [allowedExtensions, setAllowedExtensions] = useState<string[]>([])

  const loadDashboard = useCallback(async (organizationId?: string) => {
    const query = organizationId ? `?organization_id=${encodeURIComponent(organizationId)}` : ''
    const result = await apiRequest<DashboardPayload>(`/dashboard${query}`)
    setDashboard(result)
    if (result.organization) {
      setActiveOrgId(result.organization.id)
      if (result.settings) {
        setFilenameStrategy(result.settings.filename_strategy)
        setMaxUploadBytes(result.settings.max_upload_bytes)
        setStorageLimitBytes(result.settings.storage_limit_bytes)
        setAllowedExtensions(result.settings.allowed_extensions)
      }
    } else if (organizationId) {
      setActiveOrgId(organizationId)
    }
    if (result.one_time_key) setOneTimeKey(result.one_time_key)
  }, [])

  useEffect(() => {
    let active = true
    const initialRoute = routeState(window.location.pathname)
    setActiveView(initialRoute.view)
    void apiRequest<DashboardPayload>(
      `/dashboard${initialRoute.orgId ? `?organization_id=${encodeURIComponent(initialRoute.orgId)}` : ''}`,
    ).then((result) => {
      if (!active) return
      setDashboard(result)
      if (result.organization) {
        setActiveOrgId(result.organization.id)
        if (result.settings) {
          setFilenameStrategy(result.settings.filename_strategy)
          setMaxUploadBytes(result.settings.max_upload_bytes)
          setStorageLimitBytes(result.settings.storage_limit_bytes)
          setAllowedExtensions(result.settings.allowed_extensions)
        }
      }
      if (result.one_time_key) setOneTimeKey(result.one_time_key)
      setLoading(false)
    }).catch((loadError: unknown) => {
      if (active) {
        setError(loadError instanceof Error ? loadError.message : 'Unable to load workspace data.')
        setLoading(false)
      }
    })
    return () => { active = false }
  }, [])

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
    ? organizationList.find((organization) => organization.id === activeOrgId)
      ?? (dashboard?.organization?.id === activeOrgId ? dashboard.organization : null)
    : dashboard?.organization ?? null
  const activeImages = dashboard?.images ?? []
  const activeKeys = dashboard?.api_keys ?? []
  const filteredImages = useMemo(() => {
    const term = searchTerm.trim().toLowerCase()
    if (!term) return activeImages
    return activeImages.filter((image) => `${image.filename} ${image.title ?? ''} ${image.id}`.toLowerCase().includes(term))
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

  const logout = async () => {
    try {
      await apiRequest('/auth/sign-out', { method: 'POST' })
      window.location.assign('/auth/sign-in')
    } catch (signOutError) {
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
    const invalid = candidates.find((file) => !allowedExtensions.includes(file.name.split('.').pop()?.toLowerCase() ?? ''))
    if (invalid) {
      setToast(`Accepted formats: ${allowedExtensions.map((extension) => extension.toUpperCase()).join(', ')}.`)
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

  const submitUpload = async () => {
    if (!activeOrganization || selectedFiles.length === 0) {
      setToast('Select at least one image to upload.')
      return
    }
    const formData = new FormData()
    selectedFiles.forEach((file) => formData.append('files', file))
    formData.append('organization_id', activeOrganization.id)
    if (uploadTitle) formData.append('title', uploadTitle)
    if (uploadDescription) formData.append('description', uploadDescription)
    setSaving(true)
    try {
      await apiRequest<ImageRecord[]>('/dashboard/images', { method: 'POST', body: formData })
      setUploadOpen(false)
      setToast(`${selectedFiles.length} image${selectedFiles.length === 1 ? '' : 's'} uploaded.`)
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
    if (!activeOrganization || !window.confirm(`Revoke "${key.name}"? Applications using it will stop authenticating.`)) return
    try {
      await apiRequest(`/dashboard/api-keys/${encodeURIComponent(key.id)}?organization_id=${encodeURIComponent(activeOrganization.id)}`, { method: 'DELETE' })
      await loadDashboard(activeOrganization.id)
      setToast('API key revoked.')
    } catch (keyError) {
      setToast(keyError instanceof Error ? keyError.message : 'Unable to revoke API key.')
    }
  }

  const createOrganization = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSaving(true)
    try {
      const created = await apiRequest<Organization & { one_time_key: string }>('/dashboard/organizations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newOrganizationName }),
      })
      setOrganizationModalOpen(false)
      setNewOrganizationName('')
      setOneTimeKey(created.one_time_key)
      setShowToken(true)
      await loadDashboard(created.id)
      navigate('org-detail', created.id)
      setToast('Organization created with an initial API key. Copy it now.')
    } catch (createError) {
      setToast(createError instanceof Error ? createError.message : 'Unable to create organization.')
    } finally {
      setSaving(false)
    }
  }

  const deleteImage = async (image: ImageRecord) => {
    if (!activeOrganization || !window.confirm(`Delete "${image.filename}"? This cannot be undone.`)) return
    try {
      await apiRequest(`/dashboard/images/${encodeURIComponent(image.id)}?organization_id=${encodeURIComponent(activeOrganization.id)}`, { method: 'DELETE' })
      await loadDashboard(activeOrganization.id)
      setToast('Image deleted.')
    } catch (deleteError) {
      setToast(deleteError instanceof Error ? deleteError.message : 'Unable to delete image.')
    }
  }

  const saveSettings = async () => {
    if (!activeOrganization) return
    setSaving(true)
    try {
      await apiRequest('/dashboard/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          organization_id: activeOrganization.id,
          filename_strategy: filenameStrategy,
          max_upload_bytes: maxUploadBytes,
          storage_limit_bytes: storageLimitBytes,
        }),
      })
      await loadDashboard(activeOrganization.id)
      setToast('Workspace settings saved.')
    } catch (saveError) {
      setToast(saveError instanceof Error ? saveError.message : 'Unable to save settings.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <LoadingState message="Loading live workspace data" />
  if (error || !dashboard) return <ErrorState message={error || 'Workspace data is unavailable.'} retry={() => { setLoading(true); setError(''); void refresh().finally(() => setLoading(false)) }} />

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
        provider={dashboard.storage_provider}
        storageUsed={metrics.storage_bytes}
        storageLimit={activeOrganization?.storage_limit_bytes ?? 0}
        logout={logout}
        openOrganizations={() => navigate('organizations')}
      />
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumbs">
            <span className="breadcrumb-muted">{activeOrganization?.name ?? 'Denivapx'}</span>
            <span className="breadcrumb-slash">/</span>
            <span>{activeView === 'org-detail' ? activeOrganization?.name : viewTitles[activeView]}</span>
          </div>
          <div className="topbar-actions">
            <div className="status-indicator"><span className="status-dot" /> Connected to live API</div>
            <button className="icon-button" aria-label="Refresh workspace data" onClick={() => void refresh()}><Activity size={16} /></button>
            <button className="button button-dark" onClick={openUpload} disabled={!canManageWorkspace}><Upload size={16} /> Upload image</button>
          </div>
        </header>

        <main className="content">
          {activeView === 'overview' && (
            <OverviewPage
              organization={activeOrganization}
              metrics={metrics}
              images={activeImages}
              requests={dashboard.recent_requests}
              navigate={navigate}
              openUpload={openUpload}
              onSelectOrganization={(id) => navigate('org-detail', id)}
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
              deleteImage={(image) => void deleteImage(image)}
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
          {oneTimeKey && activeView !== 'org-detail' && activeView !== 'api-access' && <OneTimeKey token={oneTimeKey} show={showToken} setShow={setShowToken} copyText={copyText} clear={() => setOneTimeKey('')} />}
          {activeView === 'org-detail' && activeOrganization && (
            <OrganizationDetailPage
              organization={activeOrganization}
              images={activeImages}
              apiKeys={activeKeys}
              oneTimeKey={oneTimeKey}
              showToken={showToken}
              setShowToken={setShowToken}
              openUpload={openUpload}
              copyText={copyText}
              clearOneTimeKey={() => setOneTimeKey('')}
              revokeApiKey={(key) => void revokeApiKey(key)}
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
              copyText={copyText}
              requests={dashboard.recent_requests}
              clearOneTimeKey={() => setOneTimeKey('')}
            />
          )}
          {activeView === 'settings' && activeOrganization && (
            <SettingsPage
              filenameStrategy={filenameStrategy}
              setFilenameStrategy={setFilenameStrategy}
              maxUploadBytes={maxUploadBytes}
              setMaxUploadBytes={setMaxUploadBytes}
              storageLimitBytes={storageLimitBytes}
              setStorageLimitBytes={setStorageLimitBytes}
              usedBytes={metrics.storage_bytes}
              provider={dashboard.settings?.provider ?? dashboard.storage_provider}
              saving={saving}
              allowedExtensions={allowedExtensions}
              saveSettings={() => void saveSettings()}
            />
          )}
          {activeView !== 'organizations' && !activeOrganization && (
            <section className="panel empty-org-state"><div className="empty-state-icon"><Building2 size={20} /></div><strong>No organization selected</strong><span>Create a workspace to manage its live data.</span><button className="button button-dark" onClick={() => setOrganizationModalOpen(true)}><Plus size={14} /> Create organization</button></section>
          )}
        </main>
      </div>

      {uploadOpen && (
        <UploadModal
          selectedFiles={selectedFiles}
          uploadTitle={uploadTitle}
          uploadDescription={uploadDescription}
          maxUploadBytes={maxUploadBytes}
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
      {toast && <div className="toast"><CheckCircle2 size={17} /> {toast}</div>}
    </div>
  )
}

function LoadingState({ message }: { message: string }) {
  return <div className="auth-loading" role="status"><div className="auth-loading-mark"><span /><span /><span /></div><span>{message}</span></div>
}

function ErrorState({ message, retry }: { message: string; retry: () => void }) {
  return <main className="auth-loading auth-gate-error" role="alert"><AlertTriangle size={18} /><span>{message}</span><button className="button button-light" onClick={retry}>Try again</button></main>
}

function EmptyState({ title, message }: { title: string; message: string }) {
  return <section className="panel empty-org-state"><div className="empty-state-icon"><Building2 size={20} /></div><strong>{title}</strong><span>{message}</span></section>
}

function Sidebar({
  activeView, navigate, role, email, organizationName, provider, storageUsed, storageLimit, logout, openOrganizations,
}: {
  activeView: View
  navigate: (view: View) => void
  role: 'admin' | 'organization'
  email: string
  organizationName: string
  provider: string
  storageUsed: number
  storageLimit: number
  logout: () => void
  openOrganizations: () => void
}) {
  const usedPercent = storageLimit ? Math.min(100, storageUsed / storageLimit * 100) : 0
  return (
    <aside className="sidebar">
      <div className="brand-lockup"><img className="brand-logo" src="/denivapx-logo.png" alt="Denivapx" /></div>
      <button className="workspace-switcher" onClick={openOrganizations} aria-label="Select an organization">
        <div className="workspace-avatar">{role === 'admin' ? 'AD' : organizationName.slice(0, 2).toUpperCase()}</div>
        <div className="workspace-copy"><span className="workspace-label">{role === 'admin' ? 'Platform admin' : 'Your organizations'}</span><strong>{organizationName}</strong></div>
        <ChevronDown size={15} />
      </button>
      <div className="sidebar-section-label">Workspace</div>
      <nav className="sidebar-nav" aria-label="Primary navigation">
        {navItems.map(({ id, label, icon: Icon }) => (
          <button key={id} className={`nav-item ${activeView === id || (id === 'organizations' && activeView === 'org-detail') ? 'active' : ''}`} onClick={() => navigate(id)}>
            <span className="nav-item-left"><Icon size={17} strokeWidth={1.8} /><span>{label}</span></span>
          </button>
        ))}
      </nav>
      <div className="sidebar-section-label sidebar-section-bottom">Storage</div>
      <div className="sidebar-system-card">
        <div className="system-card-top"><span className="mini-signal" /><span>{provider}</span><Check size={14} /></div>
        <div className="system-card-value">{formatBytes(storageUsed)}{storageLimit ? ` / ${formatBytes(storageLimit)}` : ''}</div>
        <div className="meter"><span style={{ width: `${usedPercent}%` }} /></div>
        <div className="system-card-footer"><span>{storageLimit ? (usedPercent >= 80 ? 'Near limit' : 'Current usage') : 'No workspace selected'}</span><span>{storageLimit ? `${usedPercent.toFixed(0)}%` : ''}</span></div>
      </div>
      <button className="sidebar-footer" onClick={logout} title={`Sign out ${email}`}>
        <div className="avatar"><UserRound size={14} /></div>
        <div className="user-copy"><strong>{role === 'admin' ? 'Platform admin' : 'Organization owner'}</strong><span>{email}</span></div><LogOut size={16} />
      </button>
    </aside>
  )
}

function PageIntro({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description: string; actions?: ReactNode }) {
  return <div className="page-intro"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{actions && <div className="intro-actions">{actions}</div>}</div>
}

function PanelHeading({ icon: Icon, eyebrow, title, action }: { icon: typeof Activity; eyebrow: string; title: string; action?: ReactNode }) {
  return <div className="panel-heading"><div className="panel-title"><div className="panel-icon"><Icon size={15} /></div><div><div className="panel-eyebrow">{eyebrow}</div><h2>{title}</h2></div></div>{action}</div>
}

function OverviewPage({
  organization, organizations, metrics, images, requests, navigate, openUpload, onSelectOrganization, isAdmin,
}: {
  organization: Organization | null
  organizations: Organization[]
  metrics: DashboardPayload['metrics']
  images: ImageRecord[]
  requests: RequestRecord[]
  navigate: (view: View) => void
  openUpload: () => void
  onSelectOrganization: (id: string) => void
  isAdmin: boolean
}) {
  return <>
    <PageIntro
      eyebrow="Live workspace overview"
      title={organization ? organization.name : 'Denivapx control plane'}
      description={organization ? `Live image and access data for ${organization.name}.` : 'Current account and storage data from the Denivapx API.'}
      actions={<><button className="button button-dark" onClick={openUpload} disabled={!organization}><Upload size={16} /> Upload image</button><button className="button button-light" onClick={() => navigate('api-access')}><Code2 size={16} /> API access</button></>}
    />
    <div className="stats-grid">
      <StatCard label="Storage used" value={formatBytes(metrics.storage_bytes)} detail={organization ? `of ${formatBytes(organization.storage_limit_bytes)} limit` : 'across workspaces'} icon={HardDrive} />
      <StatCard label="Images" value={metrics.image_count.toLocaleString()} detail="stored image records" icon={FileImage} />
      <StatCard label="Active API keys" value={metrics.active_api_keys.toLocaleString()} detail="currently valid" icon={KeyRound} />
      <StatCard label="API requests" value={metrics.requests_30d.toLocaleString()} detail="last 30 days" icon={Activity} />
    </div>
    <div className="dashboard-grid">
      {isAdmin && !organization ? (
        <section className="panel panel-large">
          <PanelHeading icon={Building2} eyebrow="Organizations" title="Live workspaces" action={<button className="text-button" onClick={() => navigate('organizations')}>Manage <ArrowUpRight size={14} /></button>} />
          {organizations.length ? organizations.slice(0, 5).map((item) => <button className="organization-row" key={item.id} onClick={() => onSelectOrganization(item.id)}><span className="organization-cell"><span className="org-avatar">{item.initials}</span><span><strong>{item.name}</strong><small>{item.id}</small></span></span><span className="org-number">{item.image_count} images</span><span className="org-number">{formatBytes(item.storage_used_bytes)}</span><ArrowUpRight size={15} /></button>) : <div className="empty-state">No organizations have been created yet.</div>}
        </section>
      ) : (
        <section className="panel panel-large">
          <PanelHeading icon={FileImage} eyebrow="Library" title="Recent images" action={<button className="text-button" onClick={() => navigate('images')}>View library <ArrowUpRight size={14} /></button>} />
          {images.length ? <div className="asset-table"><div className="asset-table-head"><span>Asset</span><span>Size</span><span>Uploaded</span><span>Format</span><span /></div>{images.slice(0, 5).map((image) => <AssetRow key={image.id} image={image} />)}</div> : <EmptyState title="No images yet" message="Upload an image to see it appear in this workspace." />}
        </section>
      )}
      <section className="panel endpoint-panel">
        <PanelHeading icon={Code2} eyebrow="Developer access" title="Upload endpoint" />
        <div className="endpoint-url">POST <span>/v1/images</span></div>
        <p className="panel-copy">Upload files using a server-side organization API key.</p>
        <div className="code-snippet"><div className="code-topline"><span>cURL</span></div><pre><code>{`curl -X POST ${API_BASE_URL}/v1/images \\\n  -H "Authorization: Bearer $DENIVAPX_TOKEN" \\\n  -F "file=@./image.jpg"`}</code></pre></div>
        <button className="button button-light button-full" onClick={() => navigate('api-access')}><KeyRound size={15} /> Manage API keys</button>
      </section>
      <section className="panel activity-panel">
        <PanelHeading icon={Activity} eyebrow="API telemetry" title="Recent requests" action={<span className="live-label"><span className="status-dot" /> Live data</span>} />
        {requests.length ? <div className="request-table"><div className="request-head"><span>Method</span><span>Route</span><span>Status</span><span>When</span></div>{requests.slice(0, 5).map((request, index) => <div className="request-row" key={`${request.created_at}-${index}`}><span className={`method method-${request.method.toLowerCase()}`}>{request.method}</span><code>{request.route}</code><span>{request.status}</span><span className="muted-cell">{formatAgo(request.created_at)}</span></div>)}</div> : <div className="empty-state">API requests will appear here after a generated organization key is used.</div>}
      </section>
      {isAdmin && organization && <section className="panel storage-panel"><PanelHeading icon={Building2} eyebrow="Organization" title="Workspace details" /><button className="button button-light" onClick={() => onSelectOrganization(organization.id)}>View {organization.name}</button></section>}
    </div>
  </>
}

function StatCard({ label, value, detail, icon: Icon }: { label: string; value: string; detail: string; icon: typeof Activity }) {
  return <div className="stat-card"><div className="stat-top"><span>{label}</span><Icon size={16} /></div><div className="stat-value">{value}</div><div className="stat-bottom"><span>{detail}</span></div></div>
}

function AssetRow({ image }: { image: ImageRecord }) {
  return <div className="asset-row"><div className="asset-name"><div className="asset-thumb"><FileImage size={18} /></div><div><strong>{image.filename}</strong><span>{image.id}</span></div></div><span className="asset-size">{formatBytes(image.size_bytes)}</span><span className="asset-date">{formatDate(image.created_at)}</span><span className="status-tag ready"><Check size={12} /> stored</span><a className="icon-button tiny" href={image.url} target="_blank" rel="noreferrer" aria-label={`Open ${image.filename}`}><ArrowUpRight size={15} /></a></div>
}

function ImagesPage({
  images, searchTerm, setSearchTerm, openUpload, deleteImage, copyText,
}: {
  images: ImageRecord[]
  searchTerm: string
  setSearchTerm: (value: string) => void
  openUpload: () => void
  deleteImage: (image: ImageRecord) => void
  copyText: (value: string, message: string) => void
}) {
  return <>
    <PageIntro eyebrow="Live image library" title="Stored images" description="Browse images persisted by the API and copy their delivery URLs." actions={<button className="button button-dark" onClick={openUpload}><Upload size={16} /> Upload image</button>} />
    <div className="library-toolbar"><div className="search-box"><Search size={16} /><input value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Search filename, title, or image ID" /></div><div className="toolbar-meta"><span>{images.length} loaded</span></div></div>
    <section className="panel library-panel">
      {images.length ? <>
        <div className="library-table-head"><span>Image</span><span>Content type</span><span>Size</span><span>Delivery URL</span><span>Uploaded</span><span /></div>
        {images.map((image) => <div className="library-row" key={image.id}>
          <div className="library-image-cell"><a href={image.url} target="_blank" rel="noreferrer"><img className="asset-thumb large" src={image.url} alt="" /></a><div><strong>{image.filename}</strong><span>{image.title || image.id}</span></div></div>
          <span className="muted-cell">{image.content_type}</span><span className="muted-cell">{formatBytes(image.size_bytes)}</span>
          <button className="url-cell" onClick={() => void copyText(image.url, 'Delivery URL copied.')}><span>{image.url}</span><Copy size={14} /></button>
          <span className="org-date">{formatDate(image.created_at)}</span><button className="icon-button tiny" aria-label={`Delete ${image.filename}`} onClick={() => deleteImage(image)}><Trash2 size={14} /></button>
        </div>)}
      </> : <EmptyState title="No matching images" message="Images uploaded to this workspace will be listed here." />}
    </section>
  </>
}

function OrganizationsPage({
  organizations, openOrganization, createOrganization, isAdmin,
}: {
  organizations: Organization[]
  openOrganization: (organizationId: string) => void
  createOrganization: () => void
  isAdmin: boolean
}) {
  return <>
    <PageIntro eyebrow={isAdmin ? 'Platform organization directory' : 'Your organization workspaces'} title={isAdmin ? 'Live organizations' : 'Your organizations'} description={isAdmin ? 'All organizations and their image usage, loaded from the server.' : 'Create and switch between your private workspaces. Each workspace has separate images, API keys, and settings.'} actions={<button className="button button-dark" onClick={createOrganization}><Plus size={16} /> Create organization</button>} />
    <div className="org-summary-strip"><div><span>Organizations</span><strong>{organizations.length}</strong></div><div><span>Active</span><strong>{organizations.filter((organization) => organization.status === 'active').length}</strong></div><div><span>Images stored</span><strong>{organizations.reduce((count, organization) => count + organization.image_count, 0)}</strong></div><div><span>Storage used</span><strong>{formatBytes(organizations.reduce((bytes, organization) => bytes + organization.storage_used_bytes, 0))}</strong></div></div>
    <section className="panel organization-panel">
      <div className="organization-table-head"><span>Organization</span><span>API keys</span><span>Images</span><span>Storage</span><span>Last activity</span><span>Status</span><span /></div>
      {organizations.length ? organizations.map((organization) => <button className="organization-row" key={organization.id} onClick={() => openOrganization(organization.id)}>
        <span className="organization-cell"><span className="org-avatar">{organization.initials}</span><span><strong>{organization.name}</strong><small>{organization.id} · {formatDate(organization.created)}</small></span></span>
        <code className="org-key">{organization.access_key}</code><span className="org-number">{organization.image_count.toLocaleString()}</span>
        <span className="org-number">{formatBytes(organization.storage_used_bytes)} <small>/ {formatBytes(organization.storage_limit_bytes)}</small></span>
        <span className="org-date">{formatDate(organization.last_active)}</span><span className="status-tag ready"><span className="status-dot" />{organization.status}</span><ArrowUpRight size={15} />
      </button>) : <EmptyState title={isAdmin ? 'No organizations' : 'No workspaces yet'} message={isAdmin ? 'Create an organization to get started.' : 'Create your first private organization workspace to get started.'} />}
    </section>
  </>
}

function OrganizationDetailPage({
  organization, images, apiKeys, oneTimeKey, showToken, setShowToken, openUpload, copyText, clearOneTimeKey, revokeApiKey, createApiKey, back,
}: {
  organization: Organization
  images: ImageRecord[]
  apiKeys: ApiKey[]
  oneTimeKey: string
  showToken: boolean
  setShowToken: (visible: boolean) => void
  openUpload: () => void
  copyText: (value: string, message: string) => void
  clearOneTimeKey: () => void
  revokeApiKey: (key: ApiKey) => void
  createApiKey: () => void
  back: () => void
}) {
  return <>
    <div className="detail-back"><button className="text-button" onClick={back}>← All organizations</button></div>
    <PageIntro eyebrow="Live organization account" title={organization.name} description={`Persisted workspace data for ${organization.slug}.`} actions={<button className="button button-dark" onClick={openUpload}><Upload size={16} /> Upload image</button>} />
    {oneTimeKey && <OneTimeKey token={oneTimeKey} show={showToken} setShow={setShowToken} copyText={copyText} clear={clearOneTimeKey} />}
    <div className="org-detail-grid">
      <section className="panel org-metrics-panel"><div className="org-metric"><span>Image count</span><strong>{organization.image_count.toLocaleString()}</strong></div><div className="org-metric"><span>Storage used</span><strong>{formatBytes(organization.storage_used_bytes)}</strong></div><div className="org-metric"><span>Storage limit</span><strong>{formatBytes(organization.storage_limit_bytes)}</strong></div></section>
      <section className="panel org-key-panel"><PanelHeading icon={KeyRound} eyebrow="API access" title="Organization keys" action={<button className="button button-light" onClick={createApiKey}><Plus size={14} /> Create key</button>} />{apiKeys.map((key) => <KeyRow key={key.id} apiKey={key} revoke={() => revokeApiKey(key)} />)}{!apiKeys.length && <div className="empty-state">No API keys are available.</div>}</section>
    </div>
    <section className="panel org-images-panel"><PanelHeading icon={FileImage} eyebrow="Database records" title={`${organization.name} images`} action={<span className="panel-count">{images.length} loaded</span>} />{images.length ? images.map((image) => <AssetRow key={image.id} image={image} />) : <EmptyState title="No uploads yet" message="This organization's uploaded images will appear here." />}</section>
  </>
}

function OneTimeKey({
  token, show, setShow, copyText, clear,
}: {
  token: string
  show: boolean
  setShow: (value: boolean) => void
  copyText: (value: string, message: string) => void
  clear: () => void
}) {
  return <div className="one-time-key"><div><div className="eyebrow">Copy this key now</div><strong>Secret shown once</strong><span>The server stores only its hash. You cannot retrieve the full key later.</span></div><code>{show ? token : `${token.slice(0, 12)}••••••••••••`}</code><button className="button button-light" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Reveal'}</button><button className="button button-dark" onClick={() => { void copyText(token, 'API key copied.'); clear() }}><Copy size={14} /> Copy and dismiss</button></div>
}

function KeyRow({ apiKey, revoke }: { apiKey: ApiKey; revoke: () => void }) {
  return <div className="token-row"><div className="token-status"><span className={`status-dot ${apiKey.revoked ? 'revoked-dot' : ''}`} /><div><strong>{apiKey.name}</strong><span>{apiKey.revoked ? 'Revoked' : `Created ${formatDate(apiKey.created_at)} · Last used ${formatDate(apiKey.last_used_at)}`}</span></div></div><code>{apiKey.prefix}••••••••</code>{!apiKey.revoked && <button className="button button-danger" onClick={revoke}><Trash2 size={14} /> Revoke</button>}{apiKey.revoked && <span className="status-tag processing">revoked</span>}</div>
}

function ApiAccessPage({
  organization, apiKeys, oneTimeKey, showToken, setShowToken, createApiKey, revokeApiKey, copyText, requests, clearOneTimeKey,
}: {
  organization: Organization | null
  apiKeys: ApiKey[]
  oneTimeKey: string
  showToken: boolean
  setShowToken: (value: boolean) => void
  createApiKey: () => void
  revokeApiKey: (key: ApiKey) => void
  copyText: (value: string, message: string) => void
  requests: RequestRecord[]
  clearOneTimeKey: () => void
}) {
  return <>
    <PageIntro eyebrow="Live developer access" title="Organization API keys" description="Create and revoke keys persisted by the server. Secret values are only returned once." actions={<button className="button button-dark" disabled={!organization} onClick={createApiKey}><Plus size={16} /> Create API key</button>} />
    {oneTimeKey && <OneTimeKey token={oneTimeKey} show={showToken} setShow={setShowToken} copyText={copyText} clear={clearOneTimeKey} />}
    <section className="panel token-panel"><PanelHeading icon={KeyRound} eyebrow="Credentials" title={organization?.name ?? 'Select an organization'} action={<span className="secure-label"><LockKeyhole size={13} /> Hashed at rest</span>} /><p className="panel-copy">Use bearer tokens only in server-side applications. Do not expose them in browser code or public repositories.</p>{apiKeys.map((key) => <KeyRow key={key.id} apiKey={key} revoke={() => revokeApiKey(key)} />)}{!apiKeys.length && <div className="empty-state">No API keys created yet.</div>}</section>
    <section className="panel sdk-panel"><PanelHeading icon={Code2} eyebrow="Integration" title="Use a generated key" /><div className="code-snippet"><div className="code-topline"><span>cURL</span><button className="code-copy" onClick={() => void copyText(`curl -X POST ${API_BASE_URL}/v1/images -H "Authorization: Bearer $DENIVAPX_TOKEN" -F "file=@./image.jpg"`, 'Example copied.')}><Copy size={13} /></button></div><pre><code>{`curl -X POST ${API_BASE_URL}/v1/images \\\n  -H "Authorization: Bearer $DENIVAPX_TOKEN" \\\n  -F "file=@./image.jpg"`}</code></pre></div><p className="security-note"><ShieldCheck size={15} /><span>SDK access uses organization keys. Dashboard login is handled separately through Neon Auth.</span></p></section>
    <section className="panel request-panel"><PanelHeading icon={Activity} eyebrow="Recent API usage" title="Request activity" />{requests.length ? requests.map((request, index) => <div className="request-row" key={`${request.created_at}-${index}`}><span className={`method method-${request.method.toLowerCase()}`}>{request.method}</span><code>{request.route}</code><span>{request.status}</span><span>{request.duration_ms} ms</span><span>{formatAgo(request.created_at)}</span></div>) : <div className="empty-state">Requests made with generated organization keys appear after the first SDK/API call.</div>}</section>
  </>
}

function SettingsPage({
  filenameStrategy, setFilenameStrategy, maxUploadBytes, setMaxUploadBytes, storageLimitBytes, setStorageLimitBytes, usedBytes, provider, saving, allowedExtensions, saveSettings,
}: {
  filenameStrategy: 'title' | 'id'
  setFilenameStrategy: (value: 'title' | 'id') => void
  maxUploadBytes: number
  setMaxUploadBytes: (value: number) => void
  storageLimitBytes: number
  setStorageLimitBytes: (value: number) => void
  usedBytes: number
  provider: string
  saving: boolean
  allowedExtensions: string[]
  saveSettings: () => void
}) {
  const uploadMegabytes = Math.round(maxUploadBytes / 1024 ** 2)
  const storageGigabytes = Math.round(storageLimitBytes / 1024 ** 3)
  return <>
    <PageIntro eyebrow="Persisted workspace settings" title="Upload and storage policy" description="Changes are saved to the organization record and enforced by the API." actions={<button className="button button-dark" disabled={saving} onClick={saveSettings}>{saving ? 'Saving…' : 'Save changes'}</button>} />
    <div className="settings-grid">
      <section className="panel settings-panel"><PanelHeading icon={Settings2} eyebrow="Upload policy" title="Image behavior" /><div className="form-stack">
        <label className="field"><span>Filename strategy</span><select value={filenameStrategy} onChange={(event) => setFilenameStrategy(event.target.value as 'title' | 'id')}><option value="title">Title slug</option><option value="id">Immutable image ID</option></select></label>
        <label className="field"><span>Maximum upload size</span><select value={uploadMegabytes} onChange={(event) => setMaxUploadBytes(Number(event.target.value) * 1024 ** 2)}>{[5, 10, 25, 50].map((size) => <option key={size} value={size}>{size} MB</option>)}</select></label>
        <label className="field"><span>Accepted formats</span><input value={allowedExtensions.map((extension) => extension.toUpperCase()).join(', ')} readOnly /></label>
      </div></section>
      <section className="panel settings-panel"><PanelHeading icon={Database} eyebrow="Storage provider" title={provider} /><div className="provider-card"><div className="provider-icon"><HardDrive size={18} /></div><div><strong>Active on server</strong><span>Provider selection is configured using server environment variables.</span></div><span className="connected-chip"><Check size={12} /> active</span></div></section>
      <section className="panel settings-panel settings-wide"><PanelHeading icon={HardDrive} eyebrow="Capacity policy" title="Organization storage limit" action={<span className="setting-value">{storageGigabytes} GB</span>} /><div className="range-wrap"><input type="range" min="1" max="50" value={storageGigabytes} onChange={(event) => setStorageLimitBytes(Number(event.target.value) * 1024 ** 3)} /><div className="range-labels"><span>1 GB</span><span>50 GB</span></div></div><div className="capacity-breakdown"><div><span>Current usage</span><strong>{formatBytes(usedBytes)}</strong></div><div><span>Remaining</span><strong>{formatBytes(Math.max(storageLimitBytes - usedBytes, 0))}</strong></div><div><span>Limit</span><strong>{formatBytes(storageLimitBytes)}</strong></div></div></section>
    </div>
  </>
}

function UploadModal({
  selectedFiles, uploadTitle, uploadDescription, maxUploadBytes, allowedExtensions, setUploadTitle, setUploadDescription, handleFiles, submitUpload, close, saving,
}: {
  selectedFiles: File[]
  uploadTitle: string
  uploadDescription: string
  maxUploadBytes: number
  allowedExtensions: string[]
  setUploadTitle: (value: string) => void
  setUploadDescription: (value: string) => void
  handleFiles: (files?: FileList | File[]) => void
  submitUpload: () => void
  close: () => void
  saving: boolean
}) {
  const hasFiles = selectedFiles.length > 0
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) close() }}><section className="upload-drawer" role="dialog" aria-modal="true" aria-labelledby="upload-title">
    <div className="drawer-header"><div><div className="eyebrow">New assets</div><h2 id="upload-title">Upload images</h2></div><button className="icon-button" aria-label="Close upload dialog" onClick={close} disabled={saving}><X size={18} /></button></div>
    <label className={`dropzone ${hasFiles ? 'has-file' : ''}`}><input type="file" multiple accept={allowedExtensions.map((extension) => `.${extension}`).join(',')} onChange={(event) => handleFiles(event.target.files ?? undefined)} /><div className="dropzone-icon"><Upload size={22} /></div><strong>{hasFiles ? `${selectedFiles.length} image${selectedFiles.length === 1 ? '' : 's'} selected` : 'Choose image files'}</strong><span>{hasFiles ? selectedFiles.map((file) => file.name).join(', ') : `${allowedExtensions.map((extension) => extension.toUpperCase()).join(', ')} up to ${formatBytes(maxUploadBytes)} each`}</span><span className="dropzone-action">Browse files</span></label>
    <div className="form-stack drawer-fields"><label className="field"><span>Title <em>optional · applied to all selected images</em></span><input value={uploadTitle} onChange={(event) => setUploadTitle(event.target.value)} placeholder="Image title" /></label><label className="field"><span>Description <em>optional · applied to all selected images</em></span><textarea value={uploadDescription} onChange={(event) => setUploadDescription(event.target.value)} rows={3} /></label></div>
    <div className="drawer-response"><div className="response-icon"><Database size={16} /></div><div><strong>Saved by the Denivapx API</strong><span>Image metadata is stored in the workspace database.</span></div></div>
    <div className="drawer-actions"><button className="button button-light" disabled={saving} onClick={close}>Cancel</button><button className="button button-dark" disabled={saving || !hasFiles} onClick={submitUpload}><Upload size={16} /> {saving ? 'Uploading…' : `Upload ${selectedFiles.length || ''} image${selectedFiles.length === 1 ? '' : 's'}`}</button></div>
  </section></div>
}

function OrganizationModal({
  name, setName, close, submit, saving,
}: {
  name: string
  setName: (value: string) => void
  close: () => void
  submit: (event: FormEvent<HTMLFormElement>) => void
  saving: boolean
}) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close() }}><form className="small-modal" role="dialog" aria-modal="true" aria-labelledby="organization-title" onSubmit={submit}><div className="drawer-header"><div><div className="eyebrow">New organization</div><h2 id="organization-title">Create workspace</h2></div><button className="icon-button" type="button" aria-label="Close dialog" onClick={close}><X size={18} /></button></div><label className="field"><span>Organization name</span><input autoFocus required value={name} onChange={(event) => setName(event.target.value)} placeholder="Company or team name" /></label><div className="drawer-actions"><button className="button button-light" type="button" onClick={close}>Cancel</button><button className="button button-dark" type="submit" disabled={saving}>{saving ? 'Creating…' : 'Create organization'}</button></div></form></div>
}

export default App
