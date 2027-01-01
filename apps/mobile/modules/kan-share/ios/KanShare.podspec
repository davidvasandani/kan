Pod::Spec.new do |s|
  s.name = 'KanShare'
  s.version = '1.0.0'
  s.summary = 'Pending Kan share drafts'
  s.author = 'Kan'
  s.license = 'GPL-3.0'
  s.homepage = 'https://kan.bn'
  s.source = { git: 'https://github.com/davidvasandani/kan.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
