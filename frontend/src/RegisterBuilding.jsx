function addressFields(address) {
  // Sign-up also accepts a single street line. Keep it intact if it has no city or zip.
  const parts = address.split(',').map((part) => part.trim())
  if (parts.length !== 3) return { street: address }
  const [, state, postalCode] = parts[2].match(/^(.*?)\s*(\d{5}(?:-\d{4})?)?$/)
  return { street: parts[0], city: parts[1], state, postalCode }
}

function RegisterBuilding({ building, busy, error, onCancel, onSave }) {
  const { street, city, state, postalCode } = addressFields(building?.address ?? '')

  function handleSubmit(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const address = [
      data.get('streetAddress').trim(),
      data.get('city').trim(),
      [data.get('state').trim(), data.get('postalCode').trim()].filter(Boolean).join(' '),
    ].filter(Boolean).join(', ')

    onSave({ name: data.get('buildingName').trim(), address })
  }

  return (
    <form className="property-form" onSubmit={handleSubmit}>
      <div className="manager-field">
        <label htmlFor="building-name">Building name</label>
        <input
          id="building-name"
          name="buildingName"
          type="text"
          defaultValue={building?.name}
          maxLength={100}
          required
        />
      </div>
      <div className="manager-field">
        <label htmlFor="building-address">Street address</label>
        <input
          id="building-address"
          name="streetAddress"
          type="text"
          defaultValue={street}
          autoComplete="address-line1"
          maxLength={255}
          required
        />
      </div>
      <div className="manager-field">
        <label htmlFor="building-city">City</label>
        <input
          id="building-city"
          name="city"
          type="text"
          defaultValue={city}
          autoComplete="address-level2"
          required={!building}
        />
      </div>
      <div className="manager-form-row">
        <div className="manager-field">
          <label htmlFor="building-state">State / region</label>
          <input
            id="building-state"
            name="state"
            type="text"
            defaultValue={state}
            autoComplete="address-level1"
            required={!building}
          />
        </div>
        <div className="manager-field">
          <label htmlFor="building-postal">Postal code</label>
          <input
            id="building-postal"
            name="postalCode"
            type="text"
            defaultValue={postalCode}
            autoComplete="postal-code"
            required={!building}
          />
        </div>
      </div>
      <p>Residents see this name and address when they sign up.</p>
      {error && <p className="manager-form-message" role="alert">{error}</p>}
      <div className="manager-form-actions">
        <button type="button" className="manager-secondary-button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="manager-primary-button" disabled={busy}>
          {busy ? 'Saving…' : building ? 'Save changes' : 'Register building'}
        </button>
      </div>
    </form>
  )
}

export default RegisterBuilding
