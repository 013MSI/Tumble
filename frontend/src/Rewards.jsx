import { useWallet } from './PointsContext'
import { ResidentHeader, ResidentNav } from './ResidentLayout'
import TumblePoints from './TumblePoints'

export default function Rewards() {
  const { wallet, error, refresh } = useWallet()

  return (
    <main className="signup-page rewards-page">
      <ResidentHeader />
      <section className="signup-intro">
        <h1>Rewards</h1>
      </section>
      {!wallet && !error && <p role="status">Loading Tumble Points…</p>}
      {error && (
        <div className="form-message" role="alert">
          {error.status === 401 ? <a href="/login">Log in to see your rewards</a> : (
            <>
              {wallet ? 'Couldn’t refresh your points. Showing your last balance.' : error.message}
              <button type="button" className="manager-secondary-button" onClick={refresh}>Try again</button>
            </>
          )}
        </div>
      )}
      {wallet && <TumblePoints wallet={wallet} />}
      <ResidentNav active="rewards" />
    </main>
  )
}
