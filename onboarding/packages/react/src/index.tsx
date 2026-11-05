'use client'

export { useOnboarding } from './useOnboarding'
export { OnboardingWizard } from './Wizard'
export type { OnboardingWizardProps } from './Wizard'
export { OnboardingFormStep } from './FormStep'
// OnboardingChatStep lives in the `@tanstack/react-onboarding/chat` subpath so
// `@tanstack/onboarding-ai` stays an optional peer for form-only consumers.
export {
  OnboardingControl,
  OnboardingProvider,
  useOnboardingControls,
} from './controls'
export type {
  ControlComponent,
  ControlRenderProps,
  OnboardingControlComponents,
} from './controls'
export {
  fieldContext,
  formContext,
  useFieldContext,
  useFormContext,
  createOnboardingFormHook,
  useOnboardingForm,
  withOnboardingForm,
  withOnboardingFieldGroup,
  defaultFieldComponents,
  TextField,
  EmailField,
  PasswordField,
  TextareaField,
  NumberField,
  CheckboxField,
  SelectField,
  FieldError,
  fieldErrorText,
  fieldComponentName,
  resolveFieldComponent,
  syncOnlySchema,
  asyncOnlySchema,
  onboardingFieldValidators,
  onboardingStepValidators,
  onboardingStepFormOptions,
  AccountFieldGroup,
  accountFieldGroupDefaults,
} from './form'
export type {
  AccountFieldGroupValues,
  OnboardingFieldComponent,
  OnboardingFieldComponentProps,
  OnboardingFieldComponents,
} from './form'
