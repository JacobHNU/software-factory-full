using System;
using System.IO;
using System.Windows;
using CalendarNotes.Plugin;
using CalendarNotes.Plugin.Services;
using CalendarNotes.Plugin.Views;
using Prism.Ioc;
using Prism.Modularity;
using Prism.Regions;
using Prism.Unity;
using UIShell.OSGi;

namespace CalendarNotes.Shell
{
    public partial class App : PrismApplication
    {
        public App()
        {
            InitializeComponent();
        }

        protected override Window CreateShell()
        {
            return Container.Resolve<MainWindow>();
        }

        protected override void RegisterTypes(IContainerRegistry containerRegistry)
        {
            var runtime = new BundleRuntime();
            var baseDir = AppDomain.CurrentDomain.BaseDirectory;
            runtime.Install(
                Path.Combine(baseDir, "Manifest.xml"),
                Path.Combine(baseDir, "CalendarNotes.Plugin.dll"));
            runtime.Start();
            var repository = runtime.Context.GetFirstOrDefaultService<INoteRepository>();
            if (repository == null)
            {
                throw new InvalidOperationException("INoteRepository was not registered by CalendarNotesActivator.");
            }
            containerRegistry.RegisterInstance<INoteRepository>(repository);
            containerRegistry.Register<MainWindow>();
        }

        protected override void ConfigureModuleCatalog(IModuleCatalog moduleCatalog)
        {
            moduleCatalog.AddModule<CalendarNotesModule>();
        }

        protected override void OnInitialized()
        {
            base.OnInitialized();
            Container.Resolve<IRegionManager>().RequestNavigate("MainRegion", nameof(CalendarNotesView));
        }
    }
}
