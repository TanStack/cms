---
'@tanstack/cms-ui-react': minor
---

`DocForm` and `useDocForm` validate in the browser. Each field is checked against the collection schema when it loses focus and again on submit, with core's `schemaIssues`: the rules the server's write path runs. A submit that fails them doesn't call `onSubmit`, and `submit()` resolves `false`.

- Messages in `errors` (a save's `fieldErrors`) still replace the form's own.
- Fields that aren't rendered, and fields the session can't write, aren't checked.
- Custom `validate`, `unique`, relation targets, hooks and access stay server-side.
- `validate: false` turns the schema checks off.
- `fieldValidators: { [name]: fn | false }` replaces a field's check. Each function receives `{ value, doc, field, schemaError }`.
- `useDocForm` returns `fieldErrors` and `validatorsFor(name)`, which gives the `validators` for your own `form.Field`.

A field counts as blurred when focus leaves it, not when focus moves between the inputs of one array or group. `FieldInput` keeps its control mounted when an error appears or clears, so the input being typed in isn't replaced.

The admin's edit route gets the checks through `DocForm`. A save they block shows the inline errors and a "Fix the highlighted fields" alert, and sends nothing.
