// Lets a developer (or any principal) call the Foundry account's data plane: models, agents and
// the project. Subscription Owner alone does not include these data actions.

targetScope = 'resourceGroup'

@description('Name of the Foundry (AI Services) account.')
param accountName string

@description('Object id of the user or service principal to grant access to.')
param principalId string

@allowed([
  'User'
  'Group'
  'ServicePrincipal'
])
param principalType string = 'User'

// Built-in role "Foundry User" (formerly "Azure AI User").
var foundryUserRoleId = '53ca6127-db72-4b80-b1b0-d745d6d5456d'

resource account 'Microsoft.CognitiveServices/accounts@2025-06-01' existing = {
  name: accountName
}

resource foundryUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: account
  name: guid(account.id, principalId, foundryUserRoleId)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryUserRoleId)
    principalId: principalId
    principalType: principalType
  }
}
