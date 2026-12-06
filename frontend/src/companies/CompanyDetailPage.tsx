import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'

import { WorkspaceHeader } from '../WorkspaceHeader'
import { createContact, createIdempotencyKey, getCompany, isInvalidPaginationCursorError } from './companies-api'
import type { CompanyDetail, Contact } from './companies-api'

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
  const [refreshingContacts, setRefreshingContacts] = useState(false)
  const [pending, setPending] = useState(false)
  const [recentlyAdded, setRecentlyAdded] = useState<Contact[]>([])
  const [detailError, setDetailError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [nameError, setNameError] = useState<string | null>(null)
  const [paginationError, setPaginationError] = useState<string | null>(null)
  const [contactRefreshError, setContactRefreshError] = useState<string | null>(null)
  const detailRef = useRef<CompanyDetail | null>(null)
  const detailGenerationRef = useRef(0)
  const paginationRequestRef = useRef(0)
  const detailRequestControllerRef = useRef<AbortController | null>(null)
  const isMountedRef = useRef(true)
  const refreshingContactsRef = useRef(false)
  const recentlyAddedRef = useRef<Contact[]>([])
  const contactNameInputRef = useRef<HTMLInputElement>(null)
  const createAttempt = useRef<{
    companyId: string
    name: string
    email: string
    idempotencyKey: string
  } | null>(null)
  const loadingMoreRef = useRef(false)

  function addRecentlyAdded(contact: Contact) {
    if (recentlyAddedRef.current.some(({ id }) => id === contact.id)) return
    const updated = [...recentlyAddedRef.current, contact]
    recentlyAddedRef.current = updated
    setRecentlyAdded(updated)
  }

  function removeRecentlyAdded(contacts: Contact[]) {
    const visibleIds = new Set(contacts.map(({ id }) => id))
    const updated = recentlyAddedRef.current.filter(({ id }) => !visibleIds.has(id))
    recentlyAddedRef.current = updated
    setRecentlyAdded(updated)
  }

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      detailRequestControllerRef.current?.abort()
      detailRequestControllerRef.current = null
      detailGenerationRef.current += 1
      paginationRequestRef.current += 1
    }
  }, [])

  useEffect(() => {
    let active = true
    detailRequestControllerRef.current?.abort()
    if (!companyId) {
      detailRequestControllerRef.current = null
      detailRef.current = null
      detailGenerationRef.current += 1
      setDetail(null)
      setDetailError("We couldn't load this company. Refresh the page or return to Companies.")
      setLoading(false)
      return () => { active = false }
    }

    detailRef.current = null
    detailGenerationRef.current += 1
    setDetail(null)
    setDetailError(null)
    setLoading(true)
    const controller = new AbortController()
    detailRequestControllerRef.current = controller
    void getCompany(companyId, { signal: controller.signal })
      .then((result) => {
        if (active && !controller.signal.aborted) {
          detailRef.current = result
          setDetail(result)
        }
      })
      .catch(() => { if (active && !controller.signal.aborted) setDetailError("We couldn't load this company. Refresh the page or return to Companies.") })
      .finally(() => {
        if (detailRequestControllerRef.current === controller) detailRequestControllerRef.current = null
        if (active && !controller.signal.aborted) setLoading(false)
      })
    return () => {
      active = false
      controller.abort()
      if (detailRequestControllerRef.current === controller) detailRequestControllerRef.current = null
    }
  }, [companyId])

  async function loadMoreContacts() {
    const currentDetail = detailRef.current
    if (!companyId || !currentDetail?.nextCursor || loadingMoreRef.current || refreshingContactsRef.current) return
    const cursor = currentDetail.nextCursor
    const generation = detailGenerationRef.current
    const request = ++paginationRequestRef.current
    const controller = new AbortController()
    detailRequestControllerRef.current?.abort()
    detailRequestControllerRef.current = controller
    loadingMoreRef.current = true
    setPaginationError(null)
    setLoadingMore(true)
    try {
      const nextPage = await getCompany(companyId, { cursor, signal: controller.signal })
      if (!isMountedRef.current || generation !== detailGenerationRef.current) return
      const current = detailRef.current
      if (!current || current.company.id !== nextPage.company.id) return
      const existingIds = new Set(current.contacts.map(({ id }) => id))
      const updated = {
        ...current,
        contacts: [...current.contacts, ...nextPage.contacts.filter(({ id }) => !existingIds.has(id))],
        nextCursor: nextPage.nextCursor,
      }
      detailRef.current = updated
      setDetail(updated)
      removeRecentlyAdded(nextPage.contacts)
    } catch (error) {
      if (isMountedRef.current && generation === detailGenerationRef.current) {
        if (isInvalidPaginationCursorError(error)) {
          const current = detailRef.current
          if (current) {
            const updated = { ...current, nextCursor: null }
            detailRef.current = updated
            setDetail(updated)
          }
          setPaginationError('Contact pagination is out of date. Refresh the page to restart from the first page.')
        } else {
          setPaginationError('More contacts could not be loaded. Select Load more contacts to continue.')
        }
      }
    } finally {
      if (detailRequestControllerRef.current === controller) detailRequestControllerRef.current = null
      if (request === paginationRequestRef.current) {
        loadingMoreRef.current = false
        if (isMountedRef.current) setLoadingMore(false)
      }
    }
  }

  function refreshContactsAfterCreate(savedContact: Contact) {
    if (!companyId) return
    const generation = ++detailGenerationRef.current
    paginationRequestRef.current += 1
    detailRequestControllerRef.current?.abort()
    const controller = new AbortController()
    detailRequestControllerRef.current = controller
    loadingMoreRef.current = false
    setLoadingMore(false)
    refreshingContactsRef.current = true
    setRefreshingContacts(true)
    setContactRefreshError(null)

    const isCurrent = () => isMountedRef.current && generation === detailGenerationRef.current
    void getCompany(companyId, { signal: controller.signal })
      .then((result) => {
        if (!isCurrent()) return
        detailRef.current = result
        setDetail(result)
        setPaginationError(null)
        removeRecentlyAdded(result.contacts)
        if (!result.contacts.some(({ id }) => id === savedContact.id)) addRecentlyAdded(savedContact)
      })
      .catch(() => {
        if (isCurrent()) {
          setContactRefreshError('Contact added, but the contacts could not be refreshed. Refresh the page to see the latest list.')
        }
      })
      .finally(() => {
        if (detailRequestControllerRef.current === controller) detailRequestControllerRef.current = null
        if (isCurrent()) {
          refreshingContactsRef.current = false
          setRefreshingContacts(false)
        }
      })
  }

  async function submitContact(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalizedName = contactName.trim()
    if (!normalizedName) {
      setNameError('Contact name is required.')
      contactNameInputRef.current?.focus()
      return
    }
    if (!companyId) return

    setPending(true)
    setFormError(null)
    setNameError(null)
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
      if (!isMountedRef.current) return
      createAttempt.current = null
      setContactName('')
      setEmail('')
      setNameError(null)
      const currentDetail = detailRef.current
      if (currentDetail && !currentDetail.contacts.some(({ id }) => id === contact.id)) addRecentlyAdded(contact)
      setPending(false)
      refreshContactsAfterCreate(contact)
    } catch {
      if (isMountedRef.current) setFormError('Contact could not be added. Check your connection and the contact details.')
    } finally {
      if (isMountedRef.current) setPending(false)
    }
  }

  return (
    <div className="crm-page company-detail-page">
      <WorkspaceHeader activePage="company-detail" />

      <main className="company-detail-main" id="company-detail-main" tabIndex={-1}>
        {loading ? <p className="auth-message" role="status">Loading company…</p> : !detail ? (
          <>
            <header className="company-detail-heading">
              <h1>Company details</h1>
            </header>
            <p className="auth-error crm-error" role="alert">
              {detailError ?? "We couldn't load this company. Refresh the page or return to Companies."}
            </p>
            <Link to="/companies" className="crm-back-link">Back to companies</Link>
          </>
        ) : (
          <>
            <header className="company-detail-heading">
              <h1>{detail.company.name}</h1>
              <p className="crm-description">Company details and associated contacts.</p>
            </header>

            <section className="company-detail-section" aria-labelledby="contact-create-title">
              <div className="company-section-heading">
                <h2 id="contact-create-title">Add a contact</h2>
              </div>
              {formError && <p className="auth-error crm-error company-form-error" role="alert">{formError}</p>}
              <form className="auth-form company-contact-form" onSubmit={(event) => void submitContact(event)}>
                <div className="company-contact-fields">
                  <div className="company-contact-field">
                    <label htmlFor="contactName">Contact name</label>
                    <input
                      autoComplete="name"
                      aria-describedby={nameError ? 'contact-name-error' : undefined}
                      aria-invalid={nameError ? true : undefined}
                      disabled={pending}
                      id="contactName"
                      name="name"
                      maxLength={200}
                      required
                      ref={contactNameInputRef}
                      value={contactName}
                      onChange={(event) => {
                        setContactName(event.target.value)
                        if (nameError) setNameError(null)
                      }}
                    />
                    {nameError && (
                      <p className="company-field-error" id="contact-name-error" role="alert">{nameError}</p>
                    )}
                  </div>
                  <div className="company-contact-field">
                    <label htmlFor="contactEmail">Email (optional)</label>
                    <input
                      autoComplete="email"
                      disabled={pending}
                      id="contactEmail"
                      name="email"
                      type="email"
                      spellCheck={false}
                      maxLength={254}
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                    />
                  </div>
                </div>
                <button className="auth-button" type="submit" disabled={pending || loadingMore}>
                  {pending ? 'Adding contact…' : 'Add contact'}
                </button>
              </form>
            </section>

            {recentlyAdded.length > 0 && (
              <section className="company-detail-section" aria-labelledby="recently-added-title">
                <div className="company-section-heading">
                  <h2 id="recently-added-title">Recently added</h2>
                </div>
                <ul className="company-contact-list" aria-live="polite">
                  {recentlyAdded.map((recentContact) => (
                    <li className="company-contact-row" key={recentContact.id}>
                      <span className="company-contact-name">{recentContact.name}</span>
                      {recentContact.email && <span className="company-contact-email">{recentContact.email}</span>}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="company-detail-section" aria-labelledby="contact-list-title">
              <div className="company-section-heading">
                <h2 id="contact-list-title">Contacts</h2>
              </div>
              {detail.contacts.length ? (
                <ul className="company-contact-list" aria-live="polite">
                  {detail.contacts.map((contact) => (
                    <li className="company-contact-row" key={contact.id}>
                      <span className="company-contact-name">{contact.name}</span>
                      {contact.email && <span className="company-contact-email">{contact.email}</span>}
                    </li>
                  ))}
                </ul>
              ) : recentlyAdded.length === 0 ? <p className="crm-empty">No contacts yet. Add the first contact above.</p> : null}
              {detail.nextCursor && (
                <button className="auth-button auth-button-secondary" type="button" disabled={loadingMore || refreshingContacts} onClick={() => void loadMoreContacts()}>
                  {loadingMore ? 'Loading…' : refreshingContacts ? 'Refreshing contacts…' : 'Load more contacts'}
                </button>
              )}
              {paginationError && (
                <p className="auth-error crm-error company-pagination-error" role="alert">{paginationError}</p>
              )}
              {contactRefreshError && (
                <p className="auth-error crm-error company-pagination-error" role="alert">{contactRefreshError}</p>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  )
}
