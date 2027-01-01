import assert from 'node:assert/strict'
import fs from 'node:fs'

const awsSeed = JSON.parse(fs.readFileSync(new URL('../lib/persistence/bootstrap/seeds/awsRoadmapSeed.json', import.meta.url), 'utf8'))
const devopsSeed = JSON.parse(fs.readFileSync(new URL('../lib/persistence/bootstrap/seeds/devopsRoadmapSeed.json', import.meta.url), 'utf8'))
const azureSeed = JSON.parse(fs.readFileSync(new URL('../lib/persistence/bootstrap/seeds/azureRoadmapSeed.json', import.meta.url), 'utf8'))
const kubernetesPlatformSeed = JSON.parse(fs.readFileSync(new URL('../lib/persistence/bootstrap/seeds/kubernetesPlatformRoadmapSeed.json', import.meta.url), 'utf8'))
const devsecopsSupplyChainSeed = JSON.parse(fs.readFileSync(new URL('../lib/persistence/bootstrap/seeds/devsecopsSupplyChainRoadmapSeed.json', import.meta.url), 'utf8'))
const sreObservabilityCloudSeed = JSON.parse(fs.readFileSync(new URL('../lib/persistence/bootstrap/seeds/sreObservabilityCloudRoadmapSeed.json', import.meta.url), 'utf8'))
const terraformOpenTofuCloudEngineersSeed = JSON.parse(fs.readFileSync(new URL('../lib/persistence/bootstrap/seeds/terraformOpenTofuCloudEngineersRoadmapSeed.json', import.meta.url), 'utf8'))
const gitopsCicdAdvancedSeed = JSON.parse(fs.readFileSync(new URL('../lib/persistence/bootstrap/seeds/gitopsCicdAdvancedRoadmapSeed.json', import.meta.url), 'utf8'))
const finopsAwsCloudSeed = JSON.parse(fs.readFileSync(new URL('../lib/persistence/bootstrap/seeds/finopsAwsCloudRoadmapSeed.json', import.meta.url), 'utf8'))
const cloudComputingIntroSeed = JSON.parse(fs.readFileSync(new URL('../lib/persistence/bootstrap/seeds/cloudComputingIntroRoadmapSeed.json', import.meta.url), 'utf8'))
const linuxNetworkingFundamentalsSeed = JSON.parse(fs.readFileSync(new URL('../lib/persistence/bootstrap/seeds/linuxNetworkingFundamentalsRoadmapSeed.json', import.meta.url), 'utf8'))
const requiredFields = [
  'title',
  'duration',
  'objective',
  'contents',
  'importance',
  'official_resources',
  'support_videos',
  'practical_activity',
  'deliverable_evidence',
  'evaluation'
]

function assertRoadmapSeed(seed, expected) {
  assert.equal(seed.title, expected.title)
  assert.equal(seed.modules.length, expected.moduleCount)
  assert.deepEqual(Object.values(seed.evaluation_weights), expected.evaluationWeights)

  seed.modules.forEach((module, index) => {
    assert.equal(module.position, index)
    requiredFields.forEach(field => assert.ok(module[field], `${seed.title} module ${index} is missing ${field}`))
    assert.ok(Array.isArray(module.contents), `${seed.title} module ${index} contents must be a list`)
    assert.ok(Array.isArray(module.official_resources), `${seed.title} module ${index} official resources must be a list`)
    assert.ok(Array.isArray(module.support_videos), `${seed.title} module ${index} support videos must be a list`)
    assert.ok(Array.isArray(module.practical_activity), `${seed.title} module ${index} practical activity must be a list`)
    assert.ok(Array.isArray(module.deliverable_evidence), `${seed.title} module ${index} evidence must be a list`)
    assert.equal(module.quiz.length, 5, `${seed.title} module ${index} quiz question count`)
    module.quiz.forEach(question => {
      assert.ok(question.options.includes(question.answer), `${seed.title} module ${index} quiz answer must be an option`)
    })
  })
}

assertRoadmapSeed(awsSeed, {
  title: 'Roadmap AWS para cantera junior DevOps',
  moduleCount: 15,
  evaluationWeights: ['20%', '40%', '20%', '20%']
})

assertRoadmapSeed(devopsSeed, {
  title: 'Roadmap desde 0 a DevOps Junior',
  moduleCount: 13,
  evaluationWeights: ['45%', '25%', '20%', '10%']
})

assertRoadmapSeed(azureSeed, {
  title: 'Microsoft Azure: fundamentos y servicios principales',
  moduleCount: 13,
  evaluationWeights: ['25%', '40%', '25%', '10%']
})

assertRoadmapSeed(kubernetesPlatformSeed, {
  title: 'Kubernetes y OpenShift para Platform Engineers',
  moduleCount: 13,
  evaluationWeights: ['20%', '40%', '25%', '15%']
})

assertRoadmapSeed(devsecopsSupplyChainSeed, {
  title: 'DevSecOps y seguridad de la cadena de suministro',
  moduleCount: 13,
  evaluationWeights: ['20%', '35%', '25%', '20%']
})

assertRoadmapSeed(sreObservabilityCloudSeed, {
  title: 'SRE y observabilidad para entornos cloud',
  moduleCount: 13,
  evaluationWeights: ['20%', '35%', '25%', '20%']
})

assertRoadmapSeed(terraformOpenTofuCloudEngineersSeed, {
  title: 'Terraform y OpenTofu para Cloud Engineers',
  moduleCount: 15,
  evaluationWeights: ['20%', '35%', '25%', '20%']
})

assertRoadmapSeed(gitopsCicdAdvancedSeed, {
  title: 'GitOps y CI/CD avanzado con GitHub Actions y Argo CD',
  moduleCount: 12,
  evaluationWeights: ['20%', '35%', '25%', '20%']
})

assertRoadmapSeed(finopsAwsCloudSeed, {
  title: 'FinOps para entornos AWS y cloud',
  moduleCount: 13,
  evaluationWeights: ['20%', '35%', '25%', '20%']
})

assertRoadmapSeed(cloudComputingIntroSeed, {
  title: 'Introducción a Cloud Computing',
  moduleCount: 12,
  evaluationWeights: ['20%', '35%', '25%', '20%']
})

assertRoadmapSeed(linuxNetworkingFundamentalsSeed, {
  title: 'Fundamentos de Linux y redes',
  moduleCount: 13,
  evaluationWeights: ['20%', '35%', '25%', '20%']
})

console.log('Roadmap seeds OK')
