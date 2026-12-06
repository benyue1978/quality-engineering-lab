import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'

import { createContact, createIdempotencyKey, getCompany } from './companies-api'
import type { CompanyDetail } from './companies-api'

export function CompanyDetailPage() {
  const { companyId } = useParams()
  return <CompanyDetailContent key={companyId} companyId={companyId} />
}

function CompanyDetailContent({ companyId }: { companyId?: string }) {
  const [detail, setDetail] = useState<CompanyDetail | null>(null)
  const [contactName, setContactName] = useState('')
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const createAttempt = useRef<{
    companyId: string
    name: string
    email: string
    idempotencyKey: string
  } | null>(null)
  const loadingMoreRef = useRef(false)

  useEffect(() => {
    let active = true
    if (!companyId) {
      setDetail(null)
      setError('Company details could not be loaded. Return to the list and try again.')
      setLoading(false)
      return () => { active = false }
    }

    setDetail(null)
    setError(null)
    setLoading(true)
    void getCompany(companyId)
      .then((result) => { if (active) setDetail(result) })
      .catch(() => { if (active) setError('Company details could not be loaded. Return to the list and try again.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [companyId])

  async function loadMoreContacts() {
    if (!companyId || !detail?.nextCursor || loadingMoreRef.current) return
    const cursor = detail.nextCursor
    loadingMoreRef.current = true
    setLoadingMore(true)
    try {
      const nextPage = await getCompany(companyId, { cursor })
      setDetail((current) => {
        if (!current || current.company.id !== nextPage.company.id) return current
        const existingIds = new Set(current.contacts.map(({ id }) => id))
        return {
          ...current,
          contacts: [...current.contacts, ...nextPage.contacts.filter(({ id }) => !existingIds.has(id))],
          nextCursor: nextPage.nextCursor,
        }
      })
      setError(null)
    } catch {
      setError('More contacts could not be loaded. Try again.')
    } finally {
      loadingMoreRef.current = false
      setLoadingMore(false)
    }
  }

  async function submitContact(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalizedName = contactName.trim()
    if (!normalizedName) {
      setError('Contact name is required.')
      return
    }
    if (!companyId) return

    setPending(true)
    setError(null)
    try {
      const normalizedEmail = email.trim()
      const previousAttempt = createAttempt.current
      const idempotencyKey = previousAttempt?.companyId === companyId &&
        previousAttempt.name === normalizedName && previousAttempt.email === normalizedEmail
        ? previousAttempt.idempotencyKey
        : createIdempotencyKey()
      createAttempt.current = { companyId, name: normalizedName, email: normalizedEmail, idempotencyKey }
      const contact = await createContact(companyId, {
        name: normalizedName,
        ...(normalizedEmail && { email: normalizedEmail }),
      }, idempotencyKey)
      createAttempt.current = null
      setDetail((current) => {
        if (!current || current.contacts.some(({ id }) => id === contact.id)) return current
        return { ...current, contacts: [...current.contacts, contact] }
      })
      setContactName('')
      setEmail('')
    } catch {
      setError('Contact could not be saved. Check the details and try again.')
    } finally {
      setPending(false)
    }
  }

  if (loading) {
    return <main className="crm-page"><p className="auth-message" role="status">Loading company…</p></main>
  }

  if (!detail) {
    return (
      <main className="crm-page">
        <p className="site-name">Quality Engineering Lab</p>
        <p className="auth-error" role="alert">{error ?? 'Company details could not be loaded.'}</p>
        <Link to="/companies" className="crm-back-link">Back to companies</Link>
      </main>
    )
  }

  return (
    <main className="crm-page">
      <header className="crm-header">
        <div>
          <p className="site-name">Quality Engineering Lab</p>
          <p className="auth-eyebrow">Company record</p>
          <h1>{detail.company.name}</h1>
          <p className="crm-description">Company details and associated contacts.</p>
        </div>
        <nav aria-label="Workspace navigation" className="crm-navigation">
          <Link to="/companies">All companies</Link>
          <Link to="/">Account</Link>
        </nav>
      </header>

      {error && <p className="auth-error crm-error" role="alert">{error}</p>}

      <section className="crm-panel" aria-labelledby="contact-create-title">
        <div className="crm-section-heading">
          <p className="auth-eyebrow">Contact details</p>
          <h2 id="contact-create-title">Add a contact</h2>
        </div>
        <form className="auth-form crm-form" onSubmit={(event) => void submitContact(event)}>
          <label htmlFor="contactName">Contact name</label>
          <input
            autoComplete="name"
            disabled={pending}
            id="contactName"
            name="name"
            maxLength={200}
            required
            value={contactName}
            onChange={(event) => setContactName(event.target.value)}
          />
          <label htmlFor="contactEmail">Email</label>
          <span className="crm-optional" id="contactEmailHint">Optional</span>
          <input
            autoComplete="email"
            aria-describedby="contactEmailHint"
            disabled={pending}
            id="contactEmail"
            name="email"
            type="email"
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <button className="auth-button" type="submit" disabled={pending}>
            {pending ? 'Saving…' : 'Add contact'}
          </button>
        </form>
      </section>

      <section className="crm-panel" aria-labelledby="contact-list-title">
        <div className="crm-section-heading">
          <p className="auth-eyebrow">Company directory</p>
          <h2 id="contact-list-title">Contacts</h2>
        </div>
        {detail.contacts.length ? (
          <ul className="crm-contact-list" aria-live="polite">
            {detail.contacts.map((contact) => (
              <li className="crm-contact-row" key={contact.id}>
                <span className="crm-contact-name">{contact.name}</span>
                {contact.email && <span className="crm-contact-email">{contact.email}</span>}
              </li>
            ))}
          </ul>
        ) : <p className="crm-empty">No contacts yet.</p>}
        {detail.nextCursor && (
          <button className="auth-button" type="button" disabled={loadingMore} onClick={() => void loadMoreContacts()}>
            {loadingMore ? 'Loading…' : 'Load more contacts'}
          </button>
        )}
      </section>
    </main>
  )
}
