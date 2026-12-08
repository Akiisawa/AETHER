/**
 * Port for future external Identity Providers (Active Directory, OIDC, SAML 2.0).
 */
export interface ExternalIdentityProfile {
  provider: 'oidc' | 'saml' | 'active-directory';
  externalSubject: string;
  email: string;
  fullName: string;
  groups: string[];
}

export interface IdentityProviderPort {
  readonly providerId: string;
  exchangeAuthorizationCode(input: { code: string; redirectUri: string }): Promise<ExternalIdentityProfile>;
}

export * from './crypto.js';
export * from './totp.js';
export * from './licensing.js';
