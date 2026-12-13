import { useLayoutEffect, useRef } from 'react'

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
