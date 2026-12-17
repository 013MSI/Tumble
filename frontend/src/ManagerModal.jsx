import { useLayoutEffect, useRef } from 'react'
import ManagerIcon from './ManagerIcon'

export default function ManagerModal({ className, titleId, descriptionId, busy, onClose, children }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return (
    <dialog className={className} ref={ref} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={event => {
        event.preventDefault()
        event.stopPropagation()
        if (!busy) onClose()
      }}>
      {children}
    </dialog>
  )
}

// A dialog's title, the building it applies to and a close button.
export function ModalHeading({ titleId, subtitle, busy, onClose, children }) {
  return (
    <div className="inventory-heading">
      <div>
        <h2 id={titleId}>{children}</h2>
        <p>{subtitle}</p>
      </div>
      <button type="button" className="inventory-close" aria-label="Close dialog" onClick={onClose} disabled={busy}>
        <ManagerIcon name="close" size={20} />
      </button>
    </div>
  )
}
