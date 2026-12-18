import React, { useEffect, useState } from 'react';
import { Outlet, Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { isAdminSession } from '../lib/admin';

function Layout(){
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let active = true;

    const refreshAdmin = (session) => {
      setTimeout(async () => {
        if (!active) return;
        if (!session) {
          setIsAdmin(false);
          return;
        }
        const result = await isAdminSession(session);
        if (active) setIsAdmin(result.allowed);
      }, 0);
    };

    supabase.auth.getSession().then(({ data }) => {
      if (active) refreshAdmin(data.session);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      refreshAdmin(session);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const linkClass = 'text-xl md:text-2xl hover:text-sky-600 ease-in-out duration-300';

  return (
    <div className="flex min-h-screen flex-col text-white">
      <nav className="flex w-full shrink-0 flex-row items-center justify-between gap-3 px-3 py-2 md:px-6 md:py-4">
        <Link className={linkClass} to="/">Home</Link>
        <div className="flex items-center gap-4 md:gap-8">
          <Link className={linkClass} to="/commissioner">Commissioner Notes</Link>
          <Link className={linkClass} to="/enter-team">Enter Team</Link>
          {isAdmin && (
            <Link className={linkClass} to="/update-team">Update Team</Link>
          )}
        </div>
      </nav>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="shrink-0 py-4 text-center">
        <h1>© Postseason Fantasy Football 2025</h1>
      </footer>
    </div>
  )
}

export default Layout;
