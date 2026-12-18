import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import type { Dependent } from '@financeiro/shared'
import DependentMultiSelect, { PERSONAL_ID, describeDependentSelection } from './DependentMultiSelect'

const deps = [
  { id: 'a', name: 'Ana' },
  { id: 'b', name: 'Bia' },
  { id: 'c', name: 'Caio' },
] as Dependent[]

describe('DependentMultiSelect', () => {
  it('resume a seleção no botão', () => {
    expect(describeDependentSelection([], deps)).toBe('Todos')
    expect(describeDependentSelection(['a', PERSONAL_ID], deps)).toBe('Ana, Pessoal')
    expect(describeDependentSelection(['a', 'b', 'c'], deps)).toBe('3 selecionados')
  })

  it('marca mais de um dependente', () => {
    const onChange = vi.fn()
    const { rerender } = render(<DependentMultiSelect dependents={deps} value={[]} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Filtrar por dependente' }))
    fireEvent.click(screen.getByRole('option', { name: 'Ana' }))
    expect(onChange).toHaveBeenLastCalledWith(['a'])

    rerender(<DependentMultiSelect dependents={deps} value={['a']} onChange={onChange} />)
    fireEvent.click(screen.getByRole('option', { name: 'Bia' }))
    expect(onChange).toHaveBeenLastCalledWith(['a', 'b'])

    rerender(<DependentMultiSelect dependents={deps} value={['a', 'b']} onChange={onChange} />)
    fireEvent.click(screen.getByRole('option', { name: 'Ana' }))
    expect(onChange).toHaveBeenLastCalledWith(['b'])
  })

  it('oferece Pessoal e Limpar', () => {
    const onChange = vi.fn()
    render(<DependentMultiSelect dependents={deps} value={['a']} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Filtrar por dependente' }))
    expect(screen.getByRole('option', { name: 'Pessoal (sem dependente)' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Limpar' }))
    expect(onChange).toHaveBeenLastCalledWith([])
  })
})
