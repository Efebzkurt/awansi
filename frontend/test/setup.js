// What every test gets before it runs.
//
// Only the DOM matchers, for now. Anything heavier belongs in the test that
// needs it: a global that only two files use is a global the other forty have
// to read past.
import '@testing-library/jest-dom/vitest'
