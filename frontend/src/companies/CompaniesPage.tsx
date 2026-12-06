import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { WorkspaceHeader } from '../WorkspaceHeader'
import { createCompany, createIdempotencyKey, isInvalidPaginationCursorError, listCompanies } from './companies-api'
import type { CompanySummary } from './companies-api'

const countFormatter = new Intl.NumberFormat('en')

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
  const [listError, setListError] = useState<string | null>(null)
  const [paginationError, setPaginationError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [nameError, setNameError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const listRequestVersion = useRef(0)
  const loadingMoreRef = useRef(false)
  const companyNameInputRef = useRef<HTMLInputElement>(null)
  const createAttempt = useRef<{ name: string; idempotencyKey: string } | null>(null)

  const refreshCompanies = useCallback(async (
    failureMessage = "We couldn't load the company list. Refresh the page to see the latest records.",
  ) => {
    const requestVersion = ++listRequestVersion.current
    loadingMoreRef.current = false
    setLoadingMore(false)
    setLoading(true)
    setPaginationError(null)
    try {
      const result = await listCompanies()
      if (requestVersion === listRequestVersion.current) {
        setCompanies(result.companies)
        setNextCursor(result.nextCursor)
        setListLoadFailed(false)
        setListError(null)
        setPaginationError(null)
        setFormError(null)
        setNameError(null)
      }
      return requestVersion === listRequestVersion.current
    } catch {
      if (requestVersion === listRequestVersion.current) {
        setListLoadFailed(true)
        setListError(failureMessage)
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
    setPaginationError(null)
    setLoadingMore(true)
    try {
      const result = await listCompanies({ cursor })
      if (requestVersion !== listRequestVersion.current) return
      setCompanies((current) => {
        const existingIds = new Set(current.map(({ id }) => id))
        return sortCompanies([...current, ...result.companies.filter(({ id }) => !existingIds.has(id))])
      })
      setNextCursor(result.nextCursor)
    } catch (error) {
      if (requestVersion === listRequestVersion.current) {
        if (isInvalidPaginationCursorError(error)) {
          setNextCursor(null)
          setPaginationError('Company pagination is out of date. Refresh the page to restart from the first page.')
        } else {
          setPaginationError('More companies could not be loaded. Select Load more companies to continue.')
        }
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
      setNameError('Company name is required.')
      companyNameInputRef.current?.focus()
      return
    }

    setPending(true)
    setFormError(null)
    setNameError(null)
    try {
      const idempotencyKey = createAttempt.current?.name === normalizedName
        ? createAttempt.current.idempotencyKey
        : createIdempotencyKey()
      createAttempt.current = { name: normalizedName, idempotencyKey }
      const created = await createCompany(normalizedName, idempotencyKey)
      createAttempt.current = null
      setName('')
      setNameError(null)
      const refreshed = await refreshCompanies(
        'Company was saved, but the company list could not be refreshed. Reload to see the latest records.',
      )
      if (!refreshed) return
      setCompanies((current) => current.some(({ id }) => id === created.id)
        ? current
        : sortCompanies([...current, { ...created, contactCount: 0 }]))
    } catch {
      setFormError('Company could not be saved. Check your connection and the company name.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="crm-page companies-page">
      <WorkspaceHeader activePage="companies" />

      <main className="companies-main" id="companies-main" tabIndex={-1}>
        <header className="companies-heading">
          <h1>Companies</h1>
          <p>Keep company records and their contacts together.</p>
        </header>

        {formError && <p className="auth-error crm-error companies-action-error" role="alert">{formError}</p>}

        <form className="auth-form companies-create-form" onSubmit={(event) => void submitCompany(event)}>
          <h2>Add a company</h2>
          <div className="companies-name-field">
            <label htmlFor="companyName">Company name</label>
            <input
              autoComplete="organization"
              aria-describedby={nameError ? 'company-name-error' : undefined}
              aria-invalid={nameError ? true : undefined}
              id="companyName"
              name="name"
              maxLength={200}
              required
              ref={companyNameInputRef}
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                if (nameError) setNameError(null)
              }}
            />
            {nameError && <p className="companies-field-error" id="company-name-error" role="alert">{nameError}</p>}
          </div>
          <button className="auth-button" type="submit" disabled={pending}>
            {pending ? 'Saving…' : 'Create company'}
          </button>
        </form>

        <section className="companies-list-section" aria-labelledby="company-list-title">
          <div className="companies-list-heading">
            <h2 id="company-list-title">Company list</h2>
            {!loading && !listLoadFailed && companies.length > 0 && (
              <p>{countFormatter.format(companies.length)} {companies.length === 1 ? 'company' : 'companies'} shown</p>
            )}
          </div>
          {loading ? <p className="auth-message" role="status">Loading companies…</p> : listLoadFailed ? (
            <p className="companies-list-error" role="alert">{listError}</p>
          ) : (
            <ul className="crm-company-list" aria-live="polite">
              {companies.map((company) => (
                <li className="crm-company-row" key={company.id}>
                  <Link to={`/companies/${encodeURIComponent(company.id)}`} className="crm-company-link">
                    <span>{company.name}</span>
                    <span className="crm-company-meta">
                      {countFormatter.format(company.contactCount)} {company.contactCount === 1 ? 'contact' : 'contacts'}
                    </span>
                  </Link>
                </li>
              ))}
              {!companies.length && <li className="crm-empty">No companies yet. Add the first one above.</li>}
              {nextCursor && (
                <li className="companies-pagination">
                  <button className="auth-button auth-button-secondary" type="button" disabled={loadingMore} onClick={() => void loadMoreCompanies()}>
                    {loadingMore ? 'Loading…' : 'Load more companies'}
                  </button>
                </li>
              )}
            </ul>
          )}
          {paginationError && <p className="companies-list-error" role="alert">{paginationError}</p>}
        </section>
      </main>
    </div>
  )
}
