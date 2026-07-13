import { NavLink } from 'react-router-dom';

interface PortalNavProps {
  pages: Array<{
    to: string;
    label: string;
  }>;
}

export function PortalNav({ pages }: PortalNavProps) {
  return (
    <nav className="portal-nav panel" aria-label="User portal navigation">
      <div className="portal-nav-links">
        {pages.map((page) => (
          <NavLink
            key={page.to}
            to={page.to}
            className={({ isActive }) =>
              isActive ? 'portal-link portal-link-active' : 'portal-link'
            }
            end={page.to === '/'}
          >
            {page.label}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
