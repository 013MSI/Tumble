import { useEffect, useRef, useState } from 'react'
import { askAssistant } from './api'
import {
  assistantCartId, assistantExamples, confirmProblem, proposalItem, proposalTimes,
} from './assistantChat'
import { machineLabel, money, useCart } from './cart'
import MachineIcon from './MachineIcon'
import { ResidentHeader, ResidentNav } from './ResidentLayout'
import './Assistant.css'

const greeting = {
  role: 'assistant',
  text: 'Tell me when you want to do laundry and I’ll find open machines. '
    + 'Nothing is booked until you confirm a time and pay in your cart.',
}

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
        onClick={() => onConfirm(proposal)}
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
      {message.source === 'rules' && (
        <small className="assistant-source">Matched without AI</small>
      )}
    </li>
  )
}

function Assistant() {
  const cart = useCart()
  const [messages, setMessages] = useState([greeting])
  const [previousIntent, setPreviousIntent] = useState(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const logEnd = useRef(null)
  const input = useRef(null)

  useEffect(() => {
    logEnd.current?.scrollIntoView?.({ block: 'end', behavior: 'smooth' })
  }, [messages])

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
      input.current?.focus()
    }
  }

  async function confirm(proposal) {
    setConfirming(true)
    setError('')
    try {
      // Holding it in the cart re-checks the time; payment happens in checkout.
      await cart.replace([...cart.items, proposalItem(proposal)])
      window.location.assign('/cart')
    } catch (failure) {
      setError(failure.message + ' Ask again for other times.')
      setConfirming(false)
    }
  }

  return (
    <main className="signup-page book-page assistant-page">
      <ResidentHeader />
      <section className="signup-intro">
        <h1>Booking assistant</h1>
      </section>

      <ol className="assistant-log" aria-live="polite" aria-label="Conversation">
        {messages.map((message, index) => (
          <Message key={index} message={message} onConfirm={confirm} confirming={confirming} />
        ))}
        {sending && <li className="assistant-message assistant" role="status"><p>Looking for open times…</p></li>}
        <li ref={logEnd} aria-hidden="true" />
      </ol>

      {messages.length === 1 && (
        <div className="assistant-examples" role="group" aria-label="Example requests">
          {assistantExamples.map((example) => (
            <button type="button" key={example} disabled={sending} onClick={() => send(example)}>{example}</button>
          ))}
        </div>
      )}

      {error && <p className="payment-notice" role="alert">{error}</p>}

      <form className="assistant-form" onSubmit={(event) => { event.preventDefault(); void send(draft) }}>
        <label htmlFor="assistant-input" className="visually-hidden">Message</label>
        <input id="assistant-input" ref={input} value={draft} maxLength={300} autoComplete="off"
          placeholder="e.g. washer tomorrow after 6pm" disabled={sending}
          onChange={(event) => setDraft(event.target.value)} />
        <button type="submit" className="booking-continue" disabled={sending || !draft.trim()}>Send</button>
      </form>

      <ResidentNav active="assistant" />
    </main>
  )
}

export default Assistant
