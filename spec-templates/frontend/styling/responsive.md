# Responsive Design & Accessibility

Do not assume one styling stack across the current project repositories. First inspect
the current CSS solution, PostCSS/webpack configuration, design tokens, viewport
conversion, and neighboring pages. Preserve established `px`, `vw`, `rem`, or
`rpx` semantics instead of mixing unit systems.

## Responsive Behavior

- Design from content constraints, not a single screenshot width.
- Follow existing breakpoints; do not invent a second breakpoint scale.
- Keep H5 touch targets usable and account for safe areas, browser chrome,
  virtual keyboards, and long localized copy.
- Keep PC content readable at supported minimum widths; avoid stretching forms
  and text indefinitely on wide screens.
- Prefer flexible layout, wrapping, min/max constraints, and overflow handling
  over device-model checks.
- Verify loading, empty, error, overlay, and sticky/fixed states at narrow and
  wide sizes.

## Accessibility

- Use semantic HTML and native controls where practical.
- Every interactive element must be keyboard operable on PC and have a visible
  focus state.
- Provide accessible names for icon-only controls and meaningful alternatives
  for informative images.
- Do not use color alone to communicate status.
- Preserve logical focus when dialogs, pads, and overlays open or close.
- Respect reduced-motion preferences and avoid motion that blocks task
  completion.

## Styling Boundaries

- Prefer Project component tokens and existing project variables.
- Scope page-specific styles; do not patch shared-library internals globally.
- Put platform-specific presentation in the platform view rather than branching
  throughout shared styles.
- Optimize large images and avoid loading hidden platform assets.
