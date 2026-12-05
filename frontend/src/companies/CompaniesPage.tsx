import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { createCompany, listCompanies } from './companies-api'
import type { CompanySummary } from './companies-api'

export function CompaniesPage() {
  const [companies, setCompanies] = useState<CompanySummary[]>([])
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(true)
  const [listLoadFailed, setListLoadFailed] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void listCompanies()
      .then((result) => { if (active) setCompanies(result) })
      .catch(() => {
        if (active) {
          setListLoadFailed(true)
          setError('Companies could not be loaded. Try again.')
        }
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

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
      const created = await createCompany(normalizedName)
      setCompanies((current) => [{ ...created, contactCount: 0 }, ...current])
      setListLoadFailed(false)
      setName('')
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
          <p className="crm-count">{companies.length} {companies.length === 1 ? 'company' : 'companies'}</p>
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
          </ul>
        )}
      </section>
    </main>
  )
}
