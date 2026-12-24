import { render, screen } from '@testing-library/react-native';

import { Dots, dotsText, wrongNote } from '../Dots';

describe('dotsText', () => {
  it('shows levels 0–4 as four dots', () => {
    expect(dotsText(0)).toBe('○○○○');
    expect(dotsText(1)).toBe('●○○○');
    expect(dotsText(2)).toBe('●●○○');
    expect(dotsText(3)).toBe('●●●○');
    expect(dotsText(4)).toBe('●●●●');
  });
});

describe('wrongNote', () => {
  it('says "you said" for Speak and "you typed" for Listen', () => {
    expect(wrongNote('say', 'a imenta')).toBe('you said "a imenta"');
    expect(wrongNote('hear', 'the many')).toBe('you typed "the many"');
  });
  it('has no note without a recorded mistake', () => {
    expect(wrongNote('say', undefined)).toBeNull();
  });
});

describe('<Dots>', () => {
  it('renders the dots with an accessible level', async () => {
    await render(<Dots level={2} />);
    expect(screen.getByText('●●○○')).toBeTruthy();
    expect(screen.getByLabelText('level 2 of 4')).toBeTruthy();
  });
});
