---
title: Installation
description: Supported runtimes, package managers, and build setups.
sidebar:
  order: 2
---

Acme Widgets ships as an ESM package. It works in any modern bundler and in
Node 20+.

## Requirements

- **Node** 20 or newer
- A bundler that understands ESM (Vite, esbuild, Rollup, webpack 5)

## Package managers

The package name is the same everywhere:

- `npm install @acme/widgets`
- `pnpm add @acme/widgets`
- `yarn add @acme/widgets`

> Acme follows semver. Pin a major version in production and read the changelog
> before upgrading across majors.
