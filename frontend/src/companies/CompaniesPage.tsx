import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { createCompany, createIdempotencyKey, listCompanies } from './companies-api'
import type { CompanySummary } from './companies-api'

function sortCompanies(companies: CompanySummary[]) {
  return [...companies].sort((left, right) =>
    left.name.localeCompare(right.name) || left.id.localeCompare(right.id),
  )
}

export function CompaniesPage() {
  const [companies, setCompanies] = useState<CompanySummary[]>([])
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(true)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [listLoadFailed, setListLoadFailed] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listRequestVersion = useRef(0)
  const loadingMoreRef = useRef(false)
  const createAttempt = useRef<{ name: string; idempotencyKey: string } | null>(null)

  const refreshCompanies = useCallback(async (failureMessage = 'Companies could not be loaded. Try again.') => {
    const requestVersion = ++listRequestVersion.current
    loadingMoreRef.current = false
    setLoadingMore(false)
    setLoading(true)
    try {
      const result = await listCompanies()
      if (requestVersion === listRequestVersion.current) {
        setCompanies(result.companies)
        setNextCursor(result.nextCursor)
        setListLoadFailed(false)
        setError(null)
      }
      return requestVersion === listRequestVersion.current
    } catch {
      if (requestVersion === listRequestVersion.current) {
        setListLoadFailed(true)
        setError(failureMessage)
      }
      return false
    } finally {
      if (requestVersion === listRequestVersion.current) setLoading(false)
    }
  }, [])

  async function loadMoreCompanies() {
    const cursor = nextCursor
    if (!cursor || loadingMoreRef.current) return
    loadingMoreRef.current = true
    const requestVersion = listRequestVersion.current
    setLoadingMore(true)
    try {
      const result = await listCompanies({ cursor })
      if (requestVersion !== listRequestVersion.current) return
      setCompanies((current) => {
        const existingIds = new Set(current.map(({ id }) => id))
        return sortCompanies([...current, ...result.companies.filter(({ id }) => !existingIds.has(id))])
      })
      setNextCursor(result.nextCursor)
      setError(null)
    } catch {
      if (requestVersion === listRequestVersion.current) {
        setError('More companies could not be loaded. Try again.')
      }
    } finally {
      loadingMoreRef.current = false
      if (requestVersion === listRequestVersion.current) setLoadingMore(false)
    }
  }

  useEffect(() => {
    void refreshCompanies()
    return () => { listRequestVersion.current += 1 }
  }, [refreshCompanies])

  async function submitCompany(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalizedName = name.trim()
    if (!normalizedName) {
      setError('Company name is required.')
      return
    }

    setPending(true)
    setError(null)
    try {
      const idempotencyKey = createAttempt.current?.name === normalizedName
        ? createAttempt.current.idempotencyKey
        : createIdempotencyKey()
      createAttempt.current = { name: normalizedName, idempotencyKey }
      const created = await createCompany(normalizedName, idempotencyKey)
      createAttempt.current = null
      setName('')
      const refreshed = await refreshCompanies(
        'Company was saved, but the company list could not be refreshed. Reload to see the latest records.',
      )
      if (!refreshed) return
      setCompanies((current) => current.some(({ id }) => id === created.id)
        ? current
        : sortCompanies([...current, { ...created, contactCount: 0 }]))
    } catch {
      setError('Company could not be saved. Check the name and try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="crm-page">
      <header className="crm-header">
        <div>
          <p className="site-name">Quality Engineering Lab</p>
          <p className="auth-eyebrow">CRM workspace</p>
          <h1>Companies</h1>
          <p className="crm-description">Keep company records and their contacts together.</p>
        </div>
        <nav aria-label="Workspace navigation" className="crm-navigation">
          <Link to="/">Account</Link>
        </nav>
      </header>

      {error && <p className="auth-error crm-error" role="alert">{error}</p>}

      <section className="crm-panel" aria-labelledby="company-create-title">
        <div className="crm-section-heading">
          <p className="auth-eyebrow">Company details</p>
          <h2 id="company-create-title">Add a company</h2>
        </div>
        <form className="auth-form crm-form" onSubmit={(event) => void submitCompany(event)}>
          <label htmlFor="companyName">Company name</label>
          <input
            autoComplete="organization"
            id="companyName"
            name="name"
            maxLength={200}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button className="auth-button" type="submit" disabled={pending}>
            {pending ? 'Saving…' : 'Create company'}
          </button>
        </form>
      </section>

      <section className="crm-panel" aria-labelledby="company-list-title">
        <div className="crm-section-heading crm-list-heading">
          <div>
            <p className="auth-eyebrow">Your records</p>
            <h2 id="company-list-title">Company list</h2>
          </div>
          <p className="crm-count">{companies.length} {companies.length === 1 ? 'company' : 'companies'} loaded</p>
        </div>
        {loading ? <p className="auth-message" role="status">Loading companies…</p> : listLoadFailed ? (
          <p className="crm-empty">Company list unavailable.</p>
        ) : (
          <ul className="crm-company-list" aria-live="polite">
            {companies.map((company) => (
              <li className="crm-company-row" key={company.id}>
                <Link to={`/companies/${encodeURIComponent(company.id)}`} className="crm-company-link">
                  <span>{company.name}</span>
                  <span className="crm-company-meta">
                    {company.contactCount} {company.contactCount === 1 ? 'contact' : 'contacts'}
                  </span>
                </Link>
              </li>
            ))}
            {!companies.length && <li className="crm-empty">No companies yet. Add the first one above.</li>}
            {nextCursor && (
              <li className="crm-empty">
                <button className="auth-button" type="button" disabled={loadingMore} onClick={() => void loadMoreCompanies()}>
                  {loadingMore ? 'Loading…' : 'Load more companies'}
                </button>
              </li>
            )}
          </ul>
        )}
      </section>
    </main>
  )
}
