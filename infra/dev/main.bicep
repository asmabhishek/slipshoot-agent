@description('Azure region for all dev resources (matches rg-salesagent-dev).')
param location string = resourceGroup().location

@description('Azure region for PostgreSQL Flexible Server.')
param postgresLocation string = 'centralus'

@description('PostgreSQL Flexible Server SKU name.')
param postgresSkuName string = 'Standard_B1ms'

@description('Short environment suffix.')
param envName string = 'dev'

@description('Existing Log Analytics workspace name in this resource group.')
param logAnalyticsWorkspaceName string = 'log-vgr5i2fsqn5i2'

@description('Existing Microsoft Foundry / Cognitive Services account name.')
param foundryAccountName string = 'cog-tmvuy4ectwaqu'

@description('Existing Microsoft Foundry project name.')
param foundryProjectName string = 'salesagent-dev'

@description('Existing GitHub Actions OIDC User-Assigned Managed Identity name.')
param githubOidcIdentityName string = 'id-github-oidc-sales-agent'

@description('Entra ID tenant ID for staff JWT verification and PostgreSQL Entra auth.')
param entraTenantId string = tenant().tenantId

@description('Entra ID API audience (e.g. api://salesagent-portal-api or app client ID). Ignored when portalAuthClientId is set.')
param entraAudience string = 'api://salesagent-portal-api'

@description('Client ID of the portal/API Entra app registration (scripts/setup-entra-dev.ps1). Empty disables portal sign-in.')
param portalAuthClientId string = ''

@description('Key Vault secret holding the Entra client secret Easy Auth uses for the portal sign-in.')
param portalAuthClientSecretName string = 'portal-auth-client-secret'

@description('Comma-separated Entra Managed Identity OIDs allowed to call /internal/agent/turn (JSON array).')
param internalAgentAllowedPrincipalIds string = '["ae26da7a-0762-4bca-911b-b07523af0c25"]'

@description('Container image for ca-salesagent-api (replaced by CI/CD after first ACR build).')
param apiImage string = 'mcr.microsoft.com/azuredocs/containerapps-helloworld:latest'

@description('Container image for ca-salesagent-portal (replaced by CI/CD after first ACR build).')
param portalImage string = 'mcr.microsoft.com/azuredocs/containerapps-helloworld:latest'

@description('Set to true once real salesagent images are pushed to ACR so probes and app env vars activate.')
param useCustomImages bool = false

var suffix = take(uniqueString(resourceGroup().id), 6)
var acrName = 'acrsalesagent${envName}${suffix}'
var keyVaultName = 'kv-salesagent-${envName}-${suffix}'
var postgresServerName = 'psql-salesagent-${envName}-${take(postgresLocation, 3)}-${suffix}'
var postgresDbName = 'salesagent'
var caeName = 'cae-salesagent-${envName}'
var apiIdentityName = 'id-salesagent-api-${envName}'
var apiAppName = 'ca-salesagent-api'
var portalAppName = 'ca-salesagent-portal'
var storageName = 'stsalesagent${envName}${suffix}'
var tokenStoreContainerName = 'easyauth-tokens'
var portalAuthEnabled = !empty(portalAuthClientId)
// The app registration issues v2 access tokens, whose audience is the client ID.
var apiAudience = portalAuthEnabled ? portalAuthClientId : entraAudience
var portalAuthSecretRef = 'microsoft-provider-authentication-secret'

// Built-in Azure RBAC role definition IDs
var roleAcrPull = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')
var roleAcrPush = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '8311e382-0749-4cb8-b61a-304f252e45ec')
var roleKeyVaultSecretsUser = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '4633458b-17de-408a-b874-0445c86b69e6')
var roleFoundryUser = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '53ca6127-db72-4b80-b1b0-d745d6d5456d')
var roleStorageBlobDataContributor = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'ba92f5b4-2d11-453d-a403-e96b0029c9fe')

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' existing = {
  name: logAnalyticsWorkspaceName
}

resource foundryAccount 'Microsoft.CognitiveServices/accounts@2024-10-01' existing = {
  name: foundryAccountName
}

resource githubOidcIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = {
  name: githubOidcIdentityName
}

resource apiIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: apiIdentityName
  location: location
}

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: acrName
  location: location
  sku: {
    name: 'Basic'
  }
  properties: {
    adminUserEnabled: false
  }
}

resource apiAcrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(acr.id, apiIdentity.id, roleAcrPull)
  scope: acr
  properties: {
    principalId: apiIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleAcrPull
  }
}

resource ciAcrPush 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(acr.id, githubOidcIdentity.id, roleAcrPush)
  scope: acr
  properties: {
    principalId: githubOidcIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleAcrPush
  }
}

resource apiFoundryUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(foundryAccount.id, apiIdentity.id, roleFoundryUser)
  scope: foundryAccount
  properties: {
    principalId: apiIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleFoundryUser
  }
}

resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: keyVaultName
  location: location
  properties: {
    tenantId: entraTenantId
    sku: {
      family: 'A'
      name: 'standard'
    }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 7
    publicNetworkAccess: 'Enabled'
  }
}

resource apiKvSecretsUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(keyVault.id, apiIdentity.id, roleKeyVaultSecretsUser)
  scope: keyVault
  properties: {
    principalId: apiIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleKeyVaultSecretsUser
  }
}

// Easy Auth token store for the portal, reached with the shared user-assigned identity (no SAS).
resource tokenStorage 'Microsoft.Storage/storageAccounts@2023-05-01' = if (portalAuthEnabled) {
  name: storageName
  location: location
  sku: {
    name: 'Standard_LRS'
  }
  kind: 'StorageV2'
  properties: {
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
  }
}

resource tokenStoreBlobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = if (portalAuthEnabled) {
  parent: tokenStorage
  name: 'default'
}

resource tokenStoreContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = if (portalAuthEnabled) {
  parent: tokenStoreBlobService
  name: tokenStoreContainerName
  properties: {
    publicAccess: 'None'
  }
}

resource tokenStoreBlobContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (portalAuthEnabled) {
  name: guid(storageName, apiIdentity.id, roleStorageBlobDataContributor)
  scope: tokenStorage
  properties: {
    principalId: apiIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleStorageBlobDataContributor
  }
}

resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: postgresServerName
  location: postgresLocation
  sku: {
    name: postgresSkuName
    tier: 'Burstable'
  }
  properties: {
    version: '16'
    authConfig: {
      activeDirectoryAuth: 'Enabled'
      passwordAuth: 'Disabled'
      tenantId: entraTenantId
    }
    storage: {
      storageSizeGB: 32
    }
    backup: {
      backupRetentionDays: 7
      geoRedundantBackup: 'Disabled'
    }
    highAvailability: {
      mode: 'Disabled'
    }
  }
}

module postgresEntraAdmin 'modules/postgres-admin.bicep' = {
  name: 'postgres-entra-admin'
  params: {
    postgresServerName: postgres.name
    principalObjectId: apiIdentity.properties.principalId
    principalName: apiIdentityName
    tenantId: entraTenantId
  }
}

resource postgresAllowAzure 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2024-08-01' = {
  parent: postgres
  name: 'AllowAllAzureServicesAndResourcesWithinAzureIps'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

resource postgresDb 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: postgres
  name: postgresDbName
  properties: {
    charset: 'UTF8'
    collation: 'en_US.utf8'
  }
}

resource cae 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: caeName
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logAnalytics.properties.customerId
        sharedKey: logAnalytics.listKeys().primarySharedKey
      }
    }
  }
}

var databaseUrl = 'postgresql://${apiIdentityName}@${postgres.properties.fullyQualifiedDomainName}:5432/${postgresDbName}?sslmode=require'

resource apiApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: apiAppName
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${apiIdentity.id}': {}
    }
  }
  properties: {
    managedEnvironmentId: cae.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: useCustomImages ? 8000 : 80
        transport: 'auto'
        allowInsecure: false
      }
      registries: [
        {
          server: acr.properties.loginServer
          identity: apiIdentity.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'api'
          image: apiImage
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            { name: 'AZURE_CLIENT_ID', value: apiIdentity.properties.clientId }
            { name: 'SALESAGENT_ENV', value: 'staging' }
            { name: 'SALESAGENT_DATABASE_URL', value: databaseUrl }
            { name: 'SALESAGENT_DATABASE_AUTH', value: 'entra' }
            { name: 'SALESAGENT_LLM_PROVIDER', value: 'azure_foundry' }
            { name: 'SALESAGENT_AZURE_OPENAI_AUTH', value: 'entra' }
            { name: 'SALESAGENT_AZURE_OPENAI_ENDPOINT', value: 'https://${foundryAccountName}.openai.azure.com/' }
            { name: 'SALESAGENT_AZURE_OPENAI_CHAT_DEPLOYMENT', value: 'gpt-5.4-mini' }
            { name: 'SALESAGENT_FOUNDRY_PROJECT_ENDPOINT', value: 'https://${foundryAccountName}.services.ai.azure.com/api/projects/${foundryProjectName}' }
            { name: 'SALESAGENT_ENTRA_TENANT_ID', value: entraTenantId }
            { name: 'SALESAGENT_ENTRA_AUDIENCE', value: apiAudience }
            { name: 'SALESAGENT_INTERNAL_AGENT_ALLOWED_PRINCIPAL_IDS', value: internalAgentAllowedPrincipalIds }
          ]
          probes: useCustomImages ? [
            {
              type: 'Liveness'
              httpGet: {
                path: '/health'
                port: 8000
              }
              initialDelaySeconds: 10
              periodSeconds: 30
            }
            {
              type: 'Readiness'
              httpGet: {
                path: '/health'
                port: 8000
              }
              initialDelaySeconds: 5
              periodSeconds: 10
            }
          ] : []
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 3
      }
    }
  }
  dependsOn: [
    apiAcrPull
    apiFoundryUser
    apiKvSecretsUser
    postgresEntraAdmin
    postgresDb
  ]
}

resource portalApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: portalAppName
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${apiIdentity.id}': {}
    }
  }
  properties: {
    managedEnvironmentId: cae.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: useCustomImages ? 3000 : 80
        transport: 'auto'
        allowInsecure: false
      }
      registries: [
        {
          server: acr.properties.loginServer
          identity: apiIdentity.id
        }
      ]
      secrets: portalAuthEnabled ? [
        {
          name: portalAuthSecretRef
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/${portalAuthClientSecretName}'
          identity: apiIdentity.id
        }
      ] : []
    }
    template: {
      containers: [
        {
          name: 'portal'
          image: portalImage
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            { name: 'BACKEND_URL', value: 'https://${apiApp.properties.configuration.ingress.fqdn}' }
            { name: 'BACKEND_API_PREFIX', value: '/api/staff' }
          ]
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 2
      }
    }
  }
  dependsOn: [
    apiAcrPull
    apiKvSecretsUser
  ]
}

// Microsoft Entra sign-in for the portal. The token store hands the signed-in user's API access
// token to the portal proxy as X-MS-TOKEN-AAD-ACCESS-TOKEN, which it forwards as a Bearer token.
resource portalAuth 'Microsoft.App/containerApps/authConfigs@2026-07-01' = if (portalAuthEnabled) {
  parent: portalApp
  name: 'current'
  properties: {
    platform: {
      enabled: true
    }
    globalValidation: {
      unauthenticatedClientAction: 'RedirectToLoginPage'
      redirectToProvider: 'azureactivedirectory'
    }
    identityProviders: {
      azureActiveDirectory: {
        enabled: true
        registration: {
          clientId: portalAuthClientId
          clientSecretSettingName: portalAuthSecretRef
          openIdIssuer: '${environment().authentication.loginEndpoint}${entraTenantId}/v2.0'
        }
        login: {
          loginParameters: [
            'scope=openid profile email offline_access ${entraAudience}/user_impersonation'
          ]
        }
        validation: {
          allowedAudiences: [
            portalAuthClientId
            entraAudience
          ]
        }
      }
    }
    login: {
      tokenStore: {
        enabled: true
        azureBlobStorage: {
          blobContainerUri: '${tokenStorage!.properties.primaryEndpoints.blob}${tokenStoreContainerName}'
          managedIdentityResourceId: apiIdentity.id
        }
      }
    }
  }
  dependsOn: [
    tokenStoreBlobContributor
    tokenStoreContainer
  ]
}

output acrName string = acr.name
output acrLoginServer string = acr.properties.loginServer
output keyVaultName string = keyVault.name
output postgresServerFqdn string = postgres.properties.fullyQualifiedDomainName
output apiFqdn string = apiApp.properties.configuration.ingress.fqdn
output apiUrl string = 'https://${apiApp.properties.configuration.ingress.fqdn}'
output portalFqdn string = portalApp.properties.configuration.ingress.fqdn
output portalUrl string = 'https://${portalApp.properties.configuration.ingress.fqdn}'
output apiIdentityClientId string = apiIdentity.properties.clientId
output apiIdentityPrincipalId string = apiIdentity.properties.principalId
output portalAuthEnabled bool = portalAuthEnabled
