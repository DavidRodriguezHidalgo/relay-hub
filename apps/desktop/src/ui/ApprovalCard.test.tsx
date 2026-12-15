import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ApprovalCard } from './ApprovalCard';
import { approvalFixture } from './agentFixtures';

describe('ApprovalCard', () => {
  it('offers «Permitir siempre» on a normal card', () => {
    render(<ApprovalCard approval={approvalFixture} onDecide={() => {}} />);
    expect(screen.getByRole('button', { name: 'Permitir siempre este tipo' })).toBeTruthy();
  });

  it('a once-only card offers no «Permitir siempre»', () => {
    render(<ApprovalCard approval={{ ...approvalFixture, once: true }} onDecide={() => {}} />);
    expect(screen.getByRole('button', { name: 'Permitir una vez' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Permitir siempre este tipo' })).toBeNull();
  });
});
