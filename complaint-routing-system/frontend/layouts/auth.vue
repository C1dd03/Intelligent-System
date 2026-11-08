<!-- Sign-in shell. From 960px: an identity panel (system name, one line, the route a complaint takes) beside the form column, filling the window. Below that: one column, the system name above the form. -->
<template>
  <v-app class="auth-app">
    <v-main class="auth-main">
      <div class="auth-identity">
        <p class="auth-name">Complaint Routing System</p>
        <p class="auth-description">Public service complaints, decided by the office responsible.</p>
        <ol class="auth-route">
          <li>A resident reports a problem</li>
          <li>The model suggests an office</li>
          <li>The office reviews and decides</li>
        </ol>
      </div>
      <div class="auth-form-column">
        <slot />
      </div>
    </v-main>
  </v-app>
</template>

<style scoped>
.auth-app {
  font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
}

.auth-main {
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.auth-identity {
  width: 100%;
  max-width: 432px;
  margin: 0 auto;
  padding: 24px 16px 0;
}

.auth-name {
  margin: 0;
  color: rgb(var(--v-theme-primary));
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.5;
}

.auth-description,
.auth-route {
  display: none;
}

.auth-form-column {
  display: flex;
  justify-content: center;
  padding: 16px 16px 24px;
}

@media (min-width: 960px) {
  .auth-main {
    flex-direction: row;
    justify-content: flex-start;
  }

  .auth-identity {
    display: flex;
    flex: 0 0 45%;
    flex-direction: column;
    justify-content: center;
    max-width: none;
    margin: 0;
    padding: 48px;
    background: rgb(var(--v-theme-primary));
    color: rgb(var(--v-theme-on-primary));
  }

  .v-theme--dark .auth-identity {
    background: rgb(var(--v-theme-surface));
    color: rgb(var(--v-theme-on-surface));
  }

  .auth-name {
    color: inherit;
    font-size: 1.5rem;
    font-weight: 700;
    line-height: 1.25;
  }

  .auth-description {
    display: block;
    margin: 8px 0 0;
    font-size: 1rem;
    line-height: 1.5;
  }

  .auth-route {
    display: block;
    margin: 48px 0 0;
    padding: 0;
    list-style: none;
  }

  .auth-route li {
    position: relative;
    padding: 0 0 32px 24px;
    font-size: 1rem;
    line-height: 1.5;
  }

  .auth-route li:last-child {
    padding-bottom: 0;
  }

  .auth-route li::before {
    position: absolute;
    top: 8px;
    left: 0;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: currentColor;
    content: '';
    opacity: 0.8;
  }

  .auth-route li:not(:last-child)::after {
    position: absolute;
    top: 16px;
    bottom: -8px;
    left: 3px;
    width: 2px;
    background: currentColor;
    content: '';
    opacity: 0.4;
  }

  .auth-form-column {
    flex: 1 1 auto;
    align-items: center;
    min-width: 0;
    padding: 48px 32px;
  }
}
</style>
