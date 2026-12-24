var test = require('tape');
var expand = require('..');

// `performance` is only a global from Node 16 on; this package is still tested
// on Node 10/12/14, where it has to come from the perf_hooks builtin (Node 8.5+).
var performance = (typeof globalThis !== 'undefined' && globalThis.performance)
  || require('perf_hooks').performance;

// Bash keeps a quirk where a brace group followed by a comma set still expands
// (`{a},b}`). The parser rewrites the string and restarts the scan, absorbing
// one `}` per pass, so `n` trailing braces cost `n` passes over a string that
// itself grows by one `escClose` sentinel each time - quadratic in `n`. 128KB
// of this shape blocked the event loop for 27 seconds to produce 2 results.
test('the {a},b} rewrite does not run in quadratic time', function (t) {
  var build = function (n) { return '{a}' + '}'.repeat(n) + ',z}' }

  var startTime = performance.now()
  expand(build(128000))
  var elapsed = performance.now() - startTime
  // A generous bound on an algorithmic regression rather than a benchmark:
  // unpatched this exact input blocks for ~27 seconds, so the gap between fixed
  // and broken stays wide even on slow shared CI runners.
  t.ok(elapsed < 10000, 'Expected time (' + elapsed + 'ms) to be less than 10000ms')

  // Neither output bound applies: the payload yields a couple of results at any
  // size, so the cost is all in parsing.
  t.doesNotThrow(function () { expand(build(128000), { max: 1, maxLength: 1 }) })

  t.end();
})

test('maxRewrites option bounds the rescan count', function (t) {
  var build = function (n) { return '{a}' + '}'.repeat(n) + ',z}' }

  // Real `{a},b}` input needs a handful of passes, and is untouched.
  t.deepEqual(expand('{a},b}'), ['a}', 'b'])
  t.deepEqual(expand('a{},b}c'), ['a}c', 'abc'])

  // Below the bound the result matches an unbounded expansion exactly.
  var ns = [1, 10, 100]
  for (var i = 0; i < ns.length; i++) {
    t.deepEqual(
      expand(build(ns[i]), { maxRewrites: 1000 }),
      expand(build(ns[i]), { maxRewrites: 100000 }),
      ns[i] + ' trailing braces are unchanged below the bound'
    )
  }

  // Past it the scan stops restarting and the rest stays literal, rather than
  // throwing - the same way `max` and `maxLength` truncate.
  t.deepEqual(expand('{a},b}', { maxRewrites: 0 }), ['{a},b}'])
  t.ok(
    expand(build(50), { maxRewrites: 10 })[0].indexOf('{a}') === 0,
    'past the bound the group comes back literal'
  )

  t.end();
})

// Every nested set is expanded by its own `expand` call. Were the rewrite
// budget per call, each level could restart its scan `maxRewrites` times over a
// string that still holds every deeper level - quadratic in the input again.
// The budget is shared by the whole expansion instead.
test('the {a},b} rewrite stays bounded across nesting levels', function (t) {
  var groups = '{a}'.repeat(1000)
  var str = 'a'
  for (var i = 0; i < 40; i++) str = groups + '{' + str + ',z}'

  var startTime = performance.now()
  expand(str)
  var elapsed = performance.now() - startTime
  t.ok(elapsed < 10000, 'Expected time (' + elapsed + 'ms) to be less than 10000ms')

  // The top-level rewrite spends the whole budget here, so the nested set's own
  // `{a},b}` comes back literal instead of restarting another scan.
  t.deepEqual(expand('{a}{x,{a}{b,c}}'), ['{a}x', '{a}{a}b', '{a}{a}c'])
  t.deepEqual(
    expand('{a}{x,{a}{b,c}}', { maxRewrites: 1 }),
    ['{a}x', '{a}{a}{b,c}']
  )

  t.end();
})
