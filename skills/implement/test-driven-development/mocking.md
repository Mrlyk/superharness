# Substitutes at System Boundaries

Keep the module under test and its internal collaborators real. Replacing your own services or helpers with mocks can make a test pass while their integration is broken.

Use controlled substitutes only for external APIs, time, randomness, or external storage. Prefer a test database or temporary filesystem when persistence or query behavior is the contract being checked. A mocked database cannot prove that SQL filtering, joins, or pagination work.

Assert caller-visible results. Do not assert internal call counts, method order, or a mocked value simply returning unchanged. External protocol requests may be checked when that request is itself the published contract.

Do not introduce interfaces, dependency-injection layers, or production exports solely to make an otherwise ineligible unit test possible.
