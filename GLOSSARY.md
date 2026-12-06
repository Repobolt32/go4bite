# Glossary

Domain terms shared by the product, tickets, and ADRs. Definitions stay at
the business level; how each rule is implemented lives in the code and ADRs.

| Term | Meaning |
| --- | --- |
| **Penalty** | A charge the owner imposes on a rider for a failed food handback or a force-closed return. A penalty is always a positive amount and is never recorded as negative earnings or negative cash. |
| **Net payout** | The balance of a settlement after every penalty applied in it, including debt carried in from earlier settlements. It may be negative on paper. |
| **Cash paid** | The money actually paid out to the rider in a settlement. It is the net payout floored at zero: the rider is never paid a negative amount and never hands cash back at settlement. |
| **Outstanding penalty debt** | The part of an applied penalty that the settlement's earnings could not absorb. It is a positive amount the rider owes the owner, recovered from later earnings. |
| **Applied penalty** | A penalty that a settlement has counted. Each penalty is applied at most once, so it is never deducted twice. |
| **Carry-forward** | The rule that unabsorbed penalty debt moves into later settlements, where future earnings absorb it before any cash is paid. |
