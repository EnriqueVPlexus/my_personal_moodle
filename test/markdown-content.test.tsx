import React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import MarkdownContent from '../components/MarkdownContent'

describe('MarkdownContent', () => {
  it('renders GFM (tables, task lists), inline code and fenced code blocks', () => {
    const { container } = render(
      <MarkdownContent>{'| A | B |\n|---|---|\n| 1 | 2 |\n\n- [x] hecho\n\nUsa `kubectl get pods`.\n\n```bash\necho hola\n```'}</MarkdownContent>
    )
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'A' })).toBeInTheDocument()
    expect(container.querySelector('input[type="checkbox"]')).not.toBeNull()
    expect(screen.getByText('kubectl get pods').tagName).toBe('CODE')
    const block = container.querySelector('pre code')
    expect(block?.textContent).toContain('echo hola')
  })

  it('opens links in a new tab safely and drops javascript: URLs', () => {
    render(<MarkdownContent>{'[ok](https://example.com) [mal](javascript:alert(1))'}</MarkdownContent>)
    const ok = screen.getByRole('link', { name: 'ok' })
    expect(ok).toHaveAttribute('target', '_blank')
    expect(ok).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText('mal').closest('a')?.getAttribute('href') ?? '').not.toMatch(/^javascript:/i)
  })

  it('never renders raw HTML as elements', () => {
    const { container } = render(<MarkdownContent>{'<img src=x onerror="alert(1)"><script>alert(1)</script>\n\nTexto'}</MarkdownContent>)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(screen.getByText('Texto')).toBeInTheDocument()
  })
})
