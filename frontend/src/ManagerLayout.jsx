
function ManagerLayout({ section, children }) {
  return (
    <div className="manager-shell">
      <aside className="manager-sidebar">
        <div className="manager-sidebar-top">
          <div className="manager-logo">Tumble</div>
          <p className="manager-workspace-label">
            MANAGER WORKSPACE
          </p>
        </div>

        <nav className="manager-sidebar-nav" aria-label="Manager navigation">
          <p className="manager-nav-heading">
            YOUR WORKSPACE
          </p>

          <a
            href="/manager/buildings"
            className={`manager-nav-item ${
              section === 'Buildings' ? 'manager-nav-active' : ''
            }`}
            aria-current={
              section === 'Buildings' ? 'page' : undefined
            }
          >
            Buildings
          </a>
          <a
          href="/manager/machines"
            className={`manager-nav-item ${
                section === 'Machines' ? 'manager-nav-active' : ''
                }`}
            aria-current={section === 'Machines' ? 'page' : undefined}
        >
            Machines
            </a>

            <a
            href="/manager/reports"
            className={`manager-nav-item ${
                section === 'Reports' ? 'manager-nav-active' : ''
            }`}
            aria-current={section === 'Reports' ? 'page' : undefined}
        >
                Reports
            </a>
        </nav>

        <div className="manager-sidebar-footer">
          <strong>Maple House</strong>
          <span>Building manager</span>
        </div>
      </aside>

      <div className="manager-main">
        <header className="manager-topbar">
          <span>WORKSPACE / {section.toUpperCase()}</span>
          <span className="manager-user">
            Alex Morgan · Manager
          </span>
        </header>

        <main className="manager-content">
          {children}
        </main>
      </div>
    </div>
  )
}

export default ManagerLayout
