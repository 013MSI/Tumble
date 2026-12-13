import { useState } from 'react'
import { updateMe } from './api'
import LogoutButton from './LogoutButton'
import ManagerLayout from './ManagerLayout'
import { initials } from './managerData'
import { ResidentHeader, ResidentHeading, ResidentNav, ResidentProfile } from './ResidentLayout'
import SavedCards from './SavedCards'
import { useSavedCards } from './useSavedCards'
import { useUser } from './UserContext'
import './ManagerPlaces.css'

function AccountForm({ section = 'resident' }) {
  const { user, setUser } = useUser()
  const [message, setMessage] = useState(null)
  const [saving, setSaving] = useState(false)
  const [email, setEmail] = useState(user.email)
  const resident = section === 'resident'
  const passwordOnly = section === 'password'
  const changingEmail = email.trim().toLowerCase() !== user.email.toLowerCase()
  const field = resident ? 'form-field' : 'manager-field'

  async function handleSubmit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const changes = { current_password: values.get('currentPassword') }
    if (!passwordOnly) {
      changes.name = values.get('name')
      changes.email = values.get('email')
    }
    if (resident || passwordOnly) changes.new_password = values.get('newPassword')

    setSaving(true)
    setMessage(null)
    try {
      const updated = await updateMe(changes)
      setUser(updated)
      setEmail(updated.email)
      if (form.elements.newPassword) form.elements.newPassword.value = ''
      if (form.elements.currentPassword) form.elements.currentPassword.value = ''
      setMessage({ text: passwordOnly ? 'Password updated.' : 'Your changes are saved.' })
    } catch (error) {
      setMessage({ text: error.message, error: true })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      className={resident ? 'signup-form settings-form' : 'manager-form-panel profile-form'}
      onSubmit={handleSubmit}
      onChange={() => setMessage(null)}
    >
      {!resident && <h2>{passwordOnly ? 'Password' : 'Personal information'}</h2>}

      {!passwordOnly && (
        <>
          <div className={field}>
            <label htmlFor="settings-name">Full name</label>
            <input
              id="settings-name"
              name="name"
              type="text"
              defaultValue={user.name}
              autoComplete="name"
              maxLength={100}
              required
            />
          </div>
          <div className={field}>
            <label htmlFor="settings-email">Email</label>
            <input
              id="settings-email"
              name="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              maxLength={255}
              required
            />
          </div>
        </>
      )}

      {!resident && (passwordOnly || changingEmail) && (
        <div className={field}>
          <label htmlFor={`${section}-current-password`}>Current password</label>
          <input
            id={`${section}-current-password`}
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            required
          />
          {!passwordOnly && <small>Enter your password to change your email.</small>}
        </div>
      )}

      {(resident || passwordOnly) && (
        <div className={field}>
          <label htmlFor="settings-new-password">New password</label>
          <input
            id="settings-new-password"
            name="newPassword"
            type="password"
            placeholder={resident ? 'Leave blank to keep your password' : 'At least 8 characters'}
            autoComplete="new-password"
            minLength={8}
            required={passwordOnly}
          />
        </div>
      )}

      {resident && (
        <div className={field}>
          <label htmlFor="settings-current-password">Current password</label>
          <input
            id="settings-current-password"
            name="currentPassword"
            type="password"
            placeholder="Needed to change email or password"
            autoComplete="current-password"
          />
        </div>
      )}

      <button className={resident ? 'create-button' : 'manager-primary-button'} type="submit" disabled={saving}>
        {saving ? 'Saving…' : passwordOnly ? 'Update password' : 'Save changes'}
      </button>

      {message && (
        <p
          className={resident ? `settings-message${message.error ? ' error' : ''}` : 'manager-form-message'}
          role={message.error ? 'alert' : 'status'}
        >
          {message.text}
        </p>
      )}
    </form>
  )
}

function Settings() {
  const { user } = useUser()
  const saved = useSavedCards(user.role === 'tenant')

  if (user.role === 'manager') {
    return (
      <ManagerLayout section="Account">
        <div className="profile-summary">
          <span aria-hidden="true">{initials(user.name)}</span>
          <div>
            <strong>{user.name}</strong>
            <p>{user.email}</p>
          </div>
        </div>
        <div className="profile-forms">
          <AccountForm section="profile" />
          <AccountForm section="password" />
        </div>
        <LogoutButton className="manager-secondary-button profile-logout" />
      </ManagerLayout>
    )
  }

  return (
    <main className="signup-page settings-page">
      <ResidentHeader />
      <ResidentHeading><h1>Account</h1></ResidentHeading>
      <ResidentProfile inAccount />

      <SavedCards saved={saved} />
      <AccountForm />
      <ResidentNav active="account" />
    </main>
  )
}

export default Settings
