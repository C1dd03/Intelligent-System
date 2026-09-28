<!-- Centred card for the login page. -->
<template>
  <v-app>
    <v-main class="d-flex align-center justify-center pa-4">
      <v-card width="100%" max-width="440" class="pa-2">
        <v-card-title class="text-h5 text-center pt-4">Complaint Routing System</v-card-title>
        <v-card-text>
          <slot />
        </v-card-text>
      </v-card>
    </v-main>
  </v-app>
</template>
