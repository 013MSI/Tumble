import { useState } from 'react'
import { logout, updateMe } from './api'
import ManagerLayout from './ManagerLayout'
import { ResidentHeader, ResidentNav } from './ResidentLayout'
import { useUser } from './UserContext'

// Class names differ between the resident (phone) and manager (desktop) styles.
const styles = {
  tenant: {
    form: 'signup-form settings-form',
    field: 'form-field',
    save: 'create-button',
    logout: 'settings-logout-button',
  },
  manager: {
    form: 'manager-building-form settings-form',
    field: 'manager-field',
    save: 'manager-primary-button',
    logout: 'manager-secondary-button',
  },
}

function AccountForm() {
  const { user, setUser } = useUser()
  const [message, setMessage] = useState({ text: '', error: false })
  const [saving, setSaving] = useState(false)
  const css = styles[user.role]

  async function handleSubmit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)

    setSaving(true)
    setMessage({ text: '', error: false })
    try {
      const updated = await updateMe({
        name: values.get('name'),
        email: values.get('email'),
        new_password: values.get('newPassword'),
        current_password: values.get('currentPassword'),
      })
      setUser(updated)
      form.elements.newPassword.value = ''
      form.elements.currentPassword.value = ''
      setMessage({ text: 'Your changes are saved.', error: false })
    } catch (error) {
      setMessage({ text: error.message, error: true })
    } finally {
      setSaving(false)
    }
  }

  async function handleLogout() {
    try {
      await logout()
    } finally {
      window.location.assign('/login')
    }
  }

  return (
    <>
      <form className={css.form} onSubmit={handleSubmit}>
        <div className={css.field}>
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

        <div className={css.field}>
          <label htmlFor="settings-email">Email</label>
          <input
            id="settings-email"
            name="email"
            type="email"
            defaultValue={user.email}
            autoComplete="email"
            maxLength={255}
            required
          />
        </div>

        <div className={css.field}>
          <label htmlFor="settings-new-password">New password</label>
          <input
            id="settings-new-password"
            name="newPassword"
            type="password"
            placeholder="Leave blank to keep your password"
            autoComplete="new-password"
            minLength={8}
          />
        </div>

        <div className={css.field}>
          <label htmlFor="settings-current-password">Current password</label>
          <input
            id="settings-current-password"
            name="currentPassword"
            type="password"
            placeholder="Needed to change email or password"
            autoComplete="current-password"
          />
        </div>

        <button className={css.save} type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>

        {message.text && (
          <p
            className={message.error ? 'settings-message error' : 'settings-message'}
            role={message.error ? 'alert' : 'status'}
          >
            {message.text}
          </p>
        )}
      </form>

      <button type="button" className={css.logout} onClick={handleLogout}>
        Log out
      </button>
    </>
  )
}

function Settings() {
  const { user } = useUser()

  if (user.role === 'manager') {
    return (
      <ManagerLayout section="Account">
        <section className="manager-page-heading">
          <h1>Account</h1>
          <p>Manager of {user.building_name}</p>
        </section>

        <section className="manager-form-panel settings-panel">
          <AccountForm />
        </section>
      </ManagerLayout>
    )
  }

  return (
    <main className="signup-page settings-page">
      <ResidentHeader />

      <section className="signup-intro">
        <h1>Account</h1>
        <p>Resident of {user.building_name}</p>
      </section>

      <AccountForm />

      <ResidentNav active="account" />
    </main>
  )
}

export default Settings
