import { unstyledUses } from '@neyu703/react-lib/testing/pick';
import { expect, it } from 'vitest';

it('loads the styles of everything used from react-lib', () => {
  expect(unstyledUses({ sources: 'src', style: 'src/styles/global.scss' })).toEqual([]);
});
