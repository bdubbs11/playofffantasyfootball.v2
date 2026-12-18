import React from 'react';
import { Outlet, Link } from 'react-router-dom';
function Layout(){
  return (
    <div className="flex min-h-screen flex-col text-white">
      <nav className="flex w-full shrink-0 flex-row items-center justify-between px-3 py-2 md:px-6 md:py-4">
        <Link className=" text-xl md:text-2xl hover:text-sky-600 ease-in-out duration-300" to="/">Home</Link>
        <Link className=" text-xl md:text-2xl hover:text-sky-600 ease-in-out duration-300" to="/commissioner">Commissioner</Link>
        <Link className=" text-xl md:text-2xl hover:text-sky-600 ease-in-out duration-300" to="/enter-team">Enter Team</Link>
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
