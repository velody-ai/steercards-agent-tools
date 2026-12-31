// SHA-256 of previous shared skill files, including the guides condensed after v0.22.1.
// These let setup recognize untracked releases without trusting a filename or frontmatter alone.
export const legacySkillHashes: Record<string, readonly string[]> = {
  'SKILL.md': [
    'f9caad5610020045ce77a7424f3c1198af3f8bd98ced5078badf319d3af60024', // Grok Bot v0.22.1
    '5ad7b7f0d7030bda7165fa405ac4b01ba2317fed9b33dcf18cc85c60ece65c59',
    '65daf36bdc0eef949a3e7ccc3526fa7196d85c898fb5044df22d595a1464b61b',
    '22c32d9b7bf873338a1ab70ee580a622425449cd4ed4c62b6076f4eb20130c52',
    '86232a0956e99f72e69e2e20eacb53ddcef8514c8e45d64701039c7516f08c00',
    'a9d0ac1b362ebdb78d9fd5b62f0e81f5e15b748255521b91005e906e81e5eff4',
    'bd18df241f680066d17159fa2a3f83159f26baf8f224d42cdbdc88b1a283aa32',
    'caf3e379405913f4a8c367b9552c327fedea10d5bc75ac11d78e888ee815f754',
  ],
  'references/card-work.md': [
    '0080caa35994c532e876c3b0b23b570835476e62b7a2017a9ba96f9127597b61',
    '119b2978fcc6cf5fa24f1fe3e816f21d479889d7043e3ca84d43ed4340b23a9c',
    '52982a36ea70e72a65cb1fca41cf5e64d016cb102d23b3d63acdd250e1aae331',
  ],
  'references/cards.md': [
    'cfedea436b439aff2c075986bb011b192b228b862d5529ec08afcb950b4705d6',
  ],
  'references/claims-runs.md': [
    '014badf05cd8708c22ef4a7b66f400ca76cd203e0182e5b10c93de6e18e405c5',
    '9448d97241f5983b85e1cf0076fef89102758c7504455b90f2a3ca709e9f8722',
  ],
  'references/collaboration.md': [
    '71f1e5979c54b132aceea2f0386e7e83293619339a448def0fb1a40e0b487344',
  ],
  'references/discovery.md': [
    'f3f2d72c63142aaaea2f6ce7d399b11c7c314f91dcb828e6470f7a5f23e82803',
  ],
  'references/exploration.md': [
    '30352636fb8d0e641e2cf4ad472af21e57842d274295f4b6264c22e1dade9fd2',
  ],
  'references/live-link.md': [
    '029d75d53359f35a4775a1bcabb427dfd124f5d2a971038a5e40ee0e08db1062',
    '17b293e21b630f42f8fd72888c52898941e367823d6857a68c257df741cd3237',
    '82b3e48a614a6c8dd40b19e6c75ce4dfb5665873d3b3c87609e4dc8202d88ebe',
  ],
  'references/profiles.md': [
    '4aa7582a78f1fd87bd2f5dc7838abdc6e026f02a2a9a928d195f0d2852a12586',
  ],
  'references/setup.md': [
    '1fb1d1f462114ecc54f84c28da4d503c984138e2fb78c5c23effe41c39f73fe9',
    '4424984d6ed5a40936ba8c8f38481cc1664e4083be89a7d771a1ad4405ed434d',
  ],
  'scripts/codex-usage.mjs': [
    '2db2c9264b1c7e65fd249495e52572c4f6acfd3cb8694a5bee15f822e2702493',
    '939e2501f166640169c0653c50948ce3bb48a6470c2903e471015196e97f759d',
  ],
};
