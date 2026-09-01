// Every designed face, by module path (see faces.js).
//
// A file of its own because the test mirror replaces it whole: import.meta.glob
// is Vite's, and outside a browser the same list is written out statically, the
// way the component registry is (see test/build.sh).
export default import.meta.glob(
  '../faces/*.json', {eager: true, import: 'default'})
