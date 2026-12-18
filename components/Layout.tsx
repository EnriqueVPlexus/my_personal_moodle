import React from 'react'
import Header from './Header'

type Props = {
  children: React.ReactNode
  fullHeight?: boolean
}

export default function Layout({ children, fullHeight = false }: Props) {
  return (
    <div
      className={
        fullHeight
          ? 'flex h-dvh flex-col overflow-hidden bg-slate-50 text-slate-900'
          : 'flex min-h-screen flex-col bg-slate-50 text-slate-900'
      }
    >
      <Header />
      <div className={fullHeight ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'flex-1'}>
        {children}
      </div>
      {!fullHeight && (
        <footer className="px-4 py-3 text-center text-xs text-slate-400">
          v{process.env.NEXT_PUBLIC_APP_VERSION}
        </footer>
      )}
    </div>
  )
}
