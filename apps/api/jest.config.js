/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.spec.ts'],
  moduleNameMapper: {
    '^@bui-help/shared-types$': '<rootDir>/../../packages/shared-types/src/index.ts',
    '^@bui-help/trading-core$': '<rootDir>/../../packages/trading-core/src/index.ts',
    '^@bui-help/database$': '<rootDir>/../../packages/database/src/index.ts',
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }],
  },
};
