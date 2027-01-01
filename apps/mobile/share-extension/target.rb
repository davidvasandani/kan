# CocoaPods already bundles Xcodeproj. Reconcile the target on each pod install
# so an incremental Expo prebuild also picks up bundle and version changes.
project = Xcodeproj::Project.open(File.expand_path('../ios/Kan.xcodeproj', __dir__))
app = project.targets.find { |t| t.name == 'Kan' } or abort 'Missing Kan target'
info = Xcodeproj::Plist.read_from_path(File.join(project.project_dir, 'Kan/Info.plist'))
share = project.targets.find { |t| t.name == 'KanShareExtension' }
unless share
  share = project.new_target(:app_extension, 'KanShareExtension', :ios, '16.4')
  group = project.new_group('Share extension', '../share-extension')
  share.add_file_references([group.new_file('ShareViewController.swift')])
  app.add_dependency(share)
  embed = app.new_copy_files_build_phase('Embed App Extensions')
  embed.symbol_dst_subfolder_spec = :plug_ins
  embed.add_file_reference(share.product_reference)
  # Embed before scripts that read the finished app to avoid a build cycle.
  app.build_phases.move(embed, 0)
end
# The local KanShare pod also compiles this helper when reading saved drafts.
summary = '../modules/kan-share/ios/ShareLinkSummary.swift'
unless share.source_build_phase.files_references.any? { |file| file.path == summary }
  share.add_file_references([project.main_group.new_file(summary)])
end
share.build_configurations.each do |config|
  host = app.build_configurations.find { |c| c.name == config.name }
  config.build_settings.merge!(
    'APPLICATION_EXTENSION_API_ONLY' => 'YES',
    'PRODUCT_NAME' => 'KanShareExtension',
    'PRODUCT_BUNDLE_IDENTIFIER' => host.build_settings.fetch('PRODUCT_BUNDLE_IDENTIFIER') + '.share',
    'INFOPLIST_FILE' => '../share-extension/Info.plist',
    'CURRENT_PROJECT_VERSION' => info.fetch('CFBundleVersion'),
    'MARKETING_VERSION' => info.fetch('CFBundleShortVersionString'),
    'SWIFT_VERSION' => '5.0',
    'TARGETED_DEVICE_FAMILY' => '1,2',
    'SKIP_INSTALL' => 'YES'
  )
end
project.save
