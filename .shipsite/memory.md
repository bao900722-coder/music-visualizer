# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-20 · Checkout failures are recorded server-side in D1 (checkout_failed events with provider error detail + store_gate flag, orders marked failed; portal/restore 403s write sign_in_required) and abandoned unpaid checkouts are  — why: Owner chat orq_r1hxqs5619/orq_rq78b11eoe/orq_rbsdr1x30w/orq_r1cp2069jd: the buyer-visible payment failure must stay honest while the drop between buy click and payment page stays measurable; store gate prodEnabled:false is Waffo-side and only the owner can cle (from run_39432213-50c)
- 2026-12-18 · /api/pay/checkout never forces sign-in: a signed-out buyer gets a guest order (guest:<visitorKey>) and is 302'd straight to Waffo's hosted checkout, which collects the buyer's email; the entitlement is granted after paym — why: Owner request orq_r98pfecuxk ("支付还是没有处理好啊"): the forced Google sign-in before checkout was the paid-flow defect; verified 302 to pancake.waffo.ai checkout with no cookies on the dev Worker. (from run_503eb4b2-55c)

## Open issues
- 2026-12-19 · Waffo store STO_7jtXaP8nnFqhkL4TJ60p4K still prodEnabled:false / payinStatus:not_live as of 2026-12-19 despite owner saying "审核通过": live /api/pay/checkout answers 403 "Store is not approved for production payments" (prod — why: Verified today with the live key: store query returns prodEnabled:false, payinStatus:not_live; curl on music-visualizer.bao900722.workers.dev /api/pay/checkout?plan=release-pass → 502 {"error":"checkout_failed","detail":"waffo 403: Store is not approved for pr (from run_e28a65a8-852)
- 2026-12-18 · Checkout-to-hosted-page on production is code-complete but blocked by the Waffo store's own gate: store STO_7jtXaP8nnFqhkL4TJ60p4K has prodEnabled:false / payinStatus:not_live, so create-session returns "Store is not app — why: Verified live with the owner's live key: both request shapes return {"errors":[{"message":"Store is not approved for production payments","layer":"order"}]}; store query shows prodEnabled:false, payinStatus:not_live. Earlier rounds' "silent return to current p (from run_30b9b798-61c)

## Lessons
- 2026-12-19 · 深底工具站的控件边线对相邻填充必须 ≥3:1（#46685c 一档，不是 #2c4a40）；面板用色阶填充界定、不用 1px 外框；次要按钮必须写死亮字色，不能只改背景。 — why: 首绘渲染量测报 controls:contrast 1.0–1.2:1、design-tell:outlined-box、controls:answer 发丝差；二次校验通过后回写进契约控件规范。 (from run_b4d291c1-bb7-design)
- 2026-12-19 · Visualizer-export 的验收文件必须以声明的输入 id audio_file 绑定，不能把 JTBD 字符串当作文件键；工具控件状态需在契约中明写。 — why: 初稿校验直接指出 acceptance.files[audio_file] 未匹配声明的 file input，且主次按钮、未就绪、输入、下拉和滑杆状态规范缺失。 (from run_c9b79552-81f-design)
- 2026-12-18 · Waffo create-session returns {data:{sessionId,checkoutUrl}} — the parser must read data.data.* (not data.*.session.*); and every new D1 migration must be applied per env (wrangler d1 migrations apply DB --env preview --r — why: Guest checkout 502'd twice: once on the wrong response shape, once on an unapplied migration; /api/pay/checkout guest flow is now the shipped path. (from run_503eb4b2-55c)
- 2026-12-16 · Music Visualizer 设计契约已完成并通过校验：控件描边用 --line-ctl #6f837a（对工具面板约 3.9:1）、全站禁 1px 细分隔线、手机 390 主动作须在 422px 以上、风格总数只有 24（免费 12）一处可写。 — why: 首页渲染实测出 1.3:1 控件描边、9 处 hairline、手机横向溢出与首动作越半屏四类缺陷；数字不一致会让各页事实互相矛盾被质检拦下。 (from run_ed97a0f1-a00-design)
