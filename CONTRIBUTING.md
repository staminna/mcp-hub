# Contributing to Meshora

Bug reports and ideas are welcome as [issues](https://github.com/staminna/meshora/issues).
For a change to the code or the docs, open a pull request against `main`.

Before you open it:

- `npm test` passes, and so do `npx tsc --noEmit` and `npm run typecheck:web`.
- New behaviour has a test. Tests never touch real editor configs (see
  [Tests](README.md#tests)).
- Nothing secret is in the change: no tokens and no real server list.

## Contributor agreement

Meshora is open source under [AGPL-3.0](LICENSE), and what you send is published with the
rest of it under that licence. Its author may also offer Meshora under other terms, for
example as a paid edition. That is only possible if every change from someone else comes
with the agreement below, so a pull request from outside can't be merged without it.

You accept it by ticking the box in the pull request. There is nothing to sign or send.

### Meshora Contributor Agreement, version 1

1 December 2026

"You" means the person sending a contribution, or the company you send it for. A
"contribution" is any code, text or other material you send to the Meshora project to be
included in it, in a pull request or any other way. "The owner" means Jorge Domingues
Nunes, and anyone the rights in Meshora are later transferred to.

1. **You keep your copyright.** This agreement gives the owner rights. It takes none from
   you: you may use your contribution anywhere else, in any way.
2. **Copyright licence.** You grant the owner a perpetual, worldwide, non-exclusive,
   royalty-free, irrevocable licence to reproduce, change, publicly display, publicly
   perform and distribute your contribution and works based on it, and to sublicense
   those rights to others under any terms the owner chooses, including terms that are not
   open source.
3. **Patent licence.** You grant the owner, and everyone who receives Meshora from the
   owner, a perpetual, worldwide, non-exclusive, royalty-free, irrevocable licence to
   make, use, sell, offer for sale and import your contribution, alone or combined with
   Meshora, under any patent claims you can license that it would otherwise infringe.
4. **It is yours to give.** Your contribution is your own original work, or you have the
   right to send it under this agreement. If your employer has rights in what you write,
   you have its permission, or it has given those rights up. Where part of a contribution
   is someone else's work, you say so in the pull request and name its licence.
5. **No warranty.** You give your contribution as it is. You don't have to support it,
   and you promise nothing about it beyond point 4.
