window.__ModuleLoader__.load({
  id: `@marginguard/dsh-brand`,
  factory: require => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: `Module` })

    const react = require('react')

    /** Shield + check mark used in the sidebar brand slot. */
    function MarginGuardMark({ size }) {
      const edge = size || 24
      return react.createElement(
        'svg',
        {
          width: edge,
          height: edge,
          viewBox: '0 0 64 64',
          fill: 'none',
          'aria-hidden': 'true',
        },
        react.createElement('path', {
          d: 'M32 5.5 53 13v14.2c0 13.6-8.4 24.1-21 31.3C19.4 51.3 11 40.8 11 27.2V13L32 5.5Z',
          fill: 'currentColor',
          opacity: '0.16',
        }),
        react.createElement('path', {
          d: 'M32 10 48 16v11.2c0 10.1-6.1 18.1-16 24-9.9-5.9-16-13.9-16-24V16l16-6Z',
          fill: 'currentColor',
        }),
        react.createElement('path', {
          d: 'm24 31.5 6 6 11.5-12',
          stroke: '#ffffff',
          strokeWidth: '5',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    /** Text wordmark; the mark is a separate slot on purpose. */
    function MarginGuardName() {
      return react.createElement(
        'span',
        {
          style: {
            fontWeight: 700,
            fontSize: '17px',
            letterSpacing: '-0.02em',
            whiteSpace: 'nowrap',
          },
        },
        'MarginGuard',
      )
    }

    const inject = ['slots']

    function apply(ctx) {
      ctx.slots.inject('conversation.hero.brand.mark', () =>
        ctx.slots.register({ name: 'conversation.hero.brand.mark' }, MarginGuardMark),
      )
      ctx.slots.inject('sidebar.brand.mark', () =>
        ctx.slots.inject('sidebar.brand.name', function* () {
          yield ctx.slots.register({ name: 'sidebar.brand.mark' }, MarginGuardMark)
          yield ctx.slots.register({ name: 'sidebar.brand.name' }, MarginGuardName)
        }),
      )
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})
