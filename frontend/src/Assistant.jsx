import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { askAssistant } from './api'
import {
  assistantCartId, assistantExamples, confirmProblem, loadConversation, proposalItem, proposalTimes,
  saveConversation,
} from './assistantChat'
import AssistantMascot from './AssistantMascot'
import { startWasherIntro, washerIntroReason } from './washerIntro'
import { machineLabel, money, useCart } from './cart'
import MachineIcon from './MachineIcon'
import { useUser } from './UserContext'
import './Assistant.css'

function Proposal({ proposal, onConfirm, busy }) {
  const cart = useCart()
  const problem = confirmProblem(cart, proposal)
  const { day, time } = proposalTimes(proposal)
  return (
    <li className="assistant-proposal">
      <MachineIcon type={proposal.machine_type} />
      <div>
        <strong>{machineLabel(proposal)}</strong>
        <span>{day}</span>
        <span>{time} · {money.format(proposal.amount)}</span>
        {problem && <small>{problem}</small>}
      </div>
      <button type="button" className="assistant-confirm" disabled={Boolean(problem) || busy}
        onClick={event => onConfirm(proposal, event.currentTarget)}
        aria-label={`Confirm ${machineLabel(proposal)}, ${day}, ${time}`}>
        Confirm
      </button>
    </li>
  )
}

function Message({ message, onConfirm, confirming }) {
  return (
    <li className={'assistant-message ' + message.role}>
      <p>{message.text}</p>
      {message.proposals?.length > 0 && (
        <ul className="assistant-proposals" aria-label="Open times">
          {message.proposals.map((proposal) => (
            <Proposal key={proposal.machine_id + proposal.start_at} proposal={proposal}
              onConfirm={onConfirm} busy={confirming} />
          ))}
        </ul>
      )}
      {message.source === 'rules' && <small className="assistant-source">Matched without AI</small>}
    </li>
  )
}

// A floating helper on every resident page: a mascot button in the corner opens a
// chat that proposes open times. Confirm only adds a time to the cart.
export default function AssistantWidget({ introTitle }) {
  const { user } = useUser()
  const cart = useCart()
  const storageKey = 'tumble-assistant:' + user.id
  const [saved] = useState(() => loadConversation(window.sessionStorage, storageKey))
  const [intro] = useState(() => introTitle && washerIntroReason(user.id))
  // Keep the conversation on login, but greet the resident with the panel closed.
  const restoreOpen = saved.open && intro !== 'login'
  const [open, setOpen] = useState(restoreOpen)
  const [messages, setMessages] = useState(saved.messages)
  const [previousIntent, setPreviousIntent] = useState(saved.previousIntent)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const [hintSeen, setHintSeen] = useState(() => {
    if (intro && !restoreOpen) return false
    try {
      return window.localStorage.getItem('tumble-assistant-hint') === 'seen'
    } catch {
      return true
    }
  })
  const logEnd = useRef(null)
  const input = useRef(null)
  const launcher = useRef(null)

  useLayoutEffect(() => {
    if (intro && introTitle?.current && !restoreOpen) {
      return startWasherIntro(introTitle.current, launcher.current)
    }
  }, [intro, introTitle, restoreOpen])

  useEffect(() => {
    saveConversation(window.sessionStorage, storageKey, { open, messages, previousIntent })
  }, [storageKey, open, messages, previousIntent])

  useEffect(() => {
    if (!open) return
    input.current?.focus()
    logEnd.current?.scrollIntoView?.({ block: 'end' })
  }, [open, messages])

  function show() {
    setOpen(true)
    if (!hintSeen) {
      setHintSeen(true)
      try {
        window.localStorage.setItem('tumble-assistant-hint', 'seen')
      } catch {
        // The hint just shows again next time.
      }
    }
  }

  function hide() {
    setOpen(false)
    // The phone launcher is hidden until the full-screen chat unmounts.
    window.requestAnimationFrame(() => launcher.current?.focus())
  }

  function startOver() {
    setMessages([])
    setPreviousIntent(null)
    setError('')
  }

  async function send(text) {
    const message = text.trim()
    if (!message || sending) return
    setSending(true)
    setError('')
    setDraft('')
    setMessages((current) => [...current, { role: 'resident', text: message }])
    try {
      const answer = await askAssistant({ message, previousIntent, cartId: assistantCartId(cart) })
      if (answer.intent) setPreviousIntent(answer.intent)
      setMessages((current) => [...current, {
        role: 'assistant', text: answer.reply, proposals: answer.proposals, source: answer.source,
      }])
    } catch (failure) {
      setError(failure.message)
      setDraft(message)
      setMessages((current) => current.slice(0, -1))
    } finally {
      setSending(false)
    }
  }

  async function confirm(proposal, button) {
    setConfirming(true)
    setError('')
    try {
      // Holding it in the cart re-checks the time; payment happens in checkout.
      const added = proposalItem(proposal)
      await cart.replace([...cart.items, added])
      saveConversation(window.sessionStorage, storageKey, { open: false, messages, previousIntent })
      setOpen(false)
      cart.openAfterAdd(button, [added])
    } catch (failure) {
      setError(failure.message + ' Ask again for other times.')
      setConfirming(false)
    }
  }

  return (
    <div className="assistant-widget">
      {open && (
        <section className="assistant-panel" id="assistant-panel" role="dialog" aria-modal="false"
          aria-labelledby="assistant-title" onKeyDown={(event) => { if (event.key === 'Escape') hide() }}>
          <header className="assistant-header">
            <span className="assistant-avatar"><AssistantMascot size={34} /></span>
            <div>
              <h2 id="assistant-title">Tumble helper</h2>
              <p>Finds times · you confirm</p>
            </div>
            {messages.length > 0 && (
              <button type="button" className="assistant-text-button" onClick={startOver} disabled={sending}>
                Start over
              </button>
            )}
            <button type="button" className="assistant-close" aria-label="Close helper" onClick={hide}>
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M6 18 18 6" /></svg>
            </button>
          </header>

          <ol className="assistant-log" aria-live="polite" aria-label="Conversation">
            <li className="assistant-message assistant">
              <p>Hi! Tell me when you’d like to do laundry and I’ll find open machines.
                Nothing is booked until you confirm a time and pay.</p>
            </li>
            {messages.map((message, index) => (
              <Message key={index} message={message} onConfirm={confirm} confirming={confirming} />
            ))}
            {sending && (
              <li className="assistant-message assistant assistant-typing" role="status" aria-label="Looking for open times">
                <span /><span /><span />
              </li>
            )}
            <li ref={logEnd} aria-hidden="true" />
          </ol>

          {messages.length === 0 && (
            <div className="assistant-examples" role="group" aria-label="Example requests">
              {assistantExamples.map((example) => (
                <button type="button" key={example} disabled={sending} onClick={() => send(example)}>{example}</button>
              ))}
            </div>
          )}

          {error && <p className="assistant-error" role="alert">{error}</p>}

          <form className="assistant-form" onSubmit={(event) => { event.preventDefault(); void send(draft) }}>
            <label htmlFor="assistant-input" className="visually-hidden">Message</label>
            <input id="assistant-input" ref={input} value={draft} maxLength={300} autoComplete="off"
              placeholder="e.g. washer tomorrow after 6pm" disabled={sending}
              onChange={(event) => setDraft(event.target.value)} />
            <button type="submit" className="assistant-send" disabled={sending || !draft.trim()} aria-label="Send">
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
                strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14m-6-6 6 6-6 6" /></svg>
            </button>
          </form>
        </section>
      )}

      {!open && !hintSeen && (
        <button type="button" className="assistant-hint" onClick={show}>Need a laundry time?</button>
      )}
      <button type="button" ref={launcher} className="assistant-launcher" data-open={open}
        aria-expanded={open} aria-controls="assistant-panel"
        aria-label={open ? 'Close Tumble helper' : 'Open Tumble helper'}
        onClick={() => (open ? hide() : show())}>
        <AssistantMascot size={44} />
      </button>
    </div>
  )
}
