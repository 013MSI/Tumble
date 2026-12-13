import { useLayoutEffect, useRef, useState } from 'react'
import { removeCard, saveCard } from './api'
import ManagerIcon from './ManagerIcon'
import { cardBrands, cardLabel, isDeclineCard, validateCardLabel } from './testCard'
import { useUser } from './UserContext'
import './SavedCards.css'

function CardEditor({ card, onClose, onSaved }) {
  const { user } = useUser()
  const dialog = useRef(null)
  const [brand, setBrand] = useState(card.brand ?? 'visa')
  const [digits, setDigits] = useState(card.last_four ?? '')
  const [nickname, setNickname] = useState(card.nickname ?? '')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const editing = Boolean(card.card_id)
  const title = confirmRemove ? 'Remove card?' : editing ? 'Edit card' : 'Add new card'

  useLayoutEffect(() => {
    const modal = dialog.current
    modal.showModal()
    return () => modal.close()
  }, [])

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const details = { brand, last_four: digits, nickname: nickname.trim() }
    const problem = !confirmRemove && validateCardLabel(details)
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError('')
    try {
      if (confirmRemove) {
        await removeCard(user.id, card.card_id)
        onSaved(null)
      } else {
        const saved = await saveCard(user.id, card.card_id, details)
        onSaved(saved)
      }
    } catch (failure) {
      setError(failure.message)
      setBusy(false)
    }
  }

  return (
    <dialog className="saved-card-dialog" ref={dialog} aria-labelledby="card-editor-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <header>
        <h2 id="card-editor-title">{title}</h2>
        <button type="button" className="card-action" aria-label="Close" onClick={onClose} disabled={busy}>
          <ManagerIcon name="close" />
        </button>
      </header>
      <form onSubmit={submit} onChange={() => setError('')} autoComplete="off" noValidate>
        {confirmRemove ? (
          <p>Remove <strong>{cardLabel(card)}</strong> from your saved cards?</p>
        ) : (
          <>
            <p>Payments are simulated. Use four test digits.</p>
            <div className="card-editor-details">
              <div className="form-field">
                <label htmlFor="sim-brand">Brand</label>
                <div className="card-brand">
                  <img src={'/payment-brands/' + brand + '.svg'} alt="" width="30" height="20" />
                  <select id="sim-brand" value={brand} onChange={event => setBrand(event.target.value)} disabled={busy}>
                    {Object.entries(cardBrands).map(([value, label]) =>
                      <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
              </div>
              <div className="form-field">
                <label htmlFor="sim-digits">Last four digits</label>
                <input id="sim-digits" type="text" inputMode="numeric" maxLength={4} placeholder="4242"
                  autoComplete="off" value={digits} onChange={event => setDigits(event.target.value)}
                  disabled={busy} required />
              </div>
            </div>
            <div className="form-field">
              <label htmlFor="sim-label">Nickname <span>(optional)</span></label>
              <input id="sim-label" type="text" maxLength={30} placeholder="Everyday"
                autoComplete="off" value={nickname} onChange={event => setNickname(event.target.value)} disabled={busy} />
            </div>
            {isDeclineCard({ brand, last_four: digits }) && (
              <p role="status">This test card simulates a declined payment.</p>
            )}
          </>
        )}
        {error && <p className="field-error" role="alert">{error}</p>}
        <footer>
          {editing && !confirmRemove && (
            <button type="button" className="card-action card-remove" disabled={busy}
              onClick={() => { setError(''); setConfirmRemove(true) }}>
              <ManagerIcon name="trash" size={16} /> Remove
            </button>
          )}
          <button type="button" className="card-action" disabled={busy}
            onClick={() => { setError(''); if (confirmRemove) setConfirmRemove(false); else onClose() }}>
            Cancel
          </button>
          <button className={confirmRemove ? 'create-button card-confirm' : 'create-button'}
            type="submit" disabled={busy}>
            {confirmRemove ? (busy ? 'Removing…' : 'Remove card') : busy ? 'Saving…' : editing ? 'Save changes' : 'Save card'}
          </button>
        </footer>
      </form>
    </dialog>
  )
}

export default function SavedCards({ saved, selected, onSelect, disabled, error }) {
  const { cards, error: loadError, refresh } = saved
  const [editing, setEditing] = useState(null)
  const [notice, setNotice] = useState('')
  const checkout = Boolean(onSelect)
  const manual = checkout && window.location.protocol === 'https:'

  function openEditor(card) {
    setNotice('')
    setEditing(card)
  }

  function finish(savedCard) {
    setEditing(null)
    refresh()
    if (checkout && (!editing.card_id || selected?.card_id === editing.card_id)) {
      onSelect(savedCard?.card_id ?? null)
    }
    setNotice(!savedCard ? 'Card removed.' : editing.card_id ? 'Card updated.' : 'Card saved.')
  }

  return (
    <section className="saved-cards" aria-labelledby="saved-cards-title">
      <header>
        <h2 id="saved-cards-title">Saved cards</h2>
        <button type="button" className="card-action" aria-haspopup="dialog" onClick={() => openEditor({})}
          disabled={!cards || disabled}>
          <ManagerIcon name="plus" size={17} /> Add new card
        </button>
      </header>
      {loadError ? (
        <p role="alert">{loadError.message} <button className="card-action" type="button" onClick={refresh}>Try again</button></p>
      ) : !cards ? (
        <p role="status">Loading saved cards…</p>
      ) : !cards.length ? (
        <p>{checkout && !manual ? 'No saved cards yet. You can still pay with a one-time demo card.' : 'No saved cards yet.'}</p>
      ) : (
        <>
          <div className="saved-list" role={checkout ? 'radiogroup' : 'group'} aria-labelledby="saved-cards-title">
            {cards.map(card => {
              const Row = checkout ? 'label' : 'div'
              return (
                <div className="saved-row" key={card.card_id}>
                  <Row className="saved-details">
                    {checkout && (
                      <input type="radio" name="payment-method" form="checkout-card-form" value={card.card_id}
                        checked={selected?.card_id === card.card_id} onChange={() => onSelect(card.card_id)}
                        disabled={disabled} />
                    )}
                    <img src={'/payment-brands/' + card.brand + '.svg'} width="36" height="24" alt="" />
                    <span>
                      {card.nickname && <strong>{card.nickname}</strong>}
                      <span>{cardLabel(card)}</span>
                    </span>
                  </Row>
                  <button type="button" className="card-action" disabled={disabled} aria-haspopup="dialog"
                    aria-label={'Edit ' + cardLabel(card)} onClick={() => openEditor(card)}>
                    <ManagerIcon name="edit" size={15} /> <span>Edit</span>
                  </button>
                </div>
              )
            })}
            {manual && (
              <div className="saved-row">
                <label className="saved-details">
                  <input type="radio" name="payment-method" form="checkout-card-form" value="manual"
                    checked={Boolean(selected?.manual)} onChange={() => onSelect('manual')} disabled={disabled} />
                  Enter a test card manually
                </label>
              </div>
            )}
          </div>
          {checkout && !selected?.manual && <p>Payments are simulated.</p>}
        </>
      )}
      {error && <p role="alert" className="field-error">{error}</p>}
      <span className="visually-hidden" role="status">{notice}</span>
      {editing && <CardEditor card={editing} onClose={() => setEditing(null)} onSaved={finish} />}
    </section>
  )
}
