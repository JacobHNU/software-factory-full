using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Xml.Linq;

namespace UIShell.OSGi
{
    public sealed class BundleRuntime
    {
        private readonly List<ReflectiveBundle> _bundles = new List<ReflectiveBundle>();
        private readonly BundleContext _context = new BundleContext();

        public IBundleContext Context
        {
            get { return _context; }
        }

        public void Install(string manifestPath, string assemblyPath)
        {
            if (string.IsNullOrWhiteSpace(manifestPath)) throw new ArgumentException("manifestPath is required", "manifestPath");
            if (string.IsNullOrWhiteSpace(assemblyPath)) throw new ArgumentException("assemblyPath is required", "assemblyPath");
            if (!File.Exists(manifestPath)) throw new FileNotFoundException("Bundle manifest was not found.", manifestPath);
            if (!File.Exists(assemblyPath)) throw new FileNotFoundException("Bundle assembly was not found.", assemblyPath);

            var document = XDocument.Load(manifestPath);
            var root = document.Root;
            if (root == null || root.Name.LocalName != "Bundle")
            {
                throw new InvalidOperationException("Manifest.xml root must be Bundle.");
            }

            var symbolicName = AttributeValue(root, "SymbolicName");
            var version = AttributeValue(root, "Version");
            var activator = root.Elements().FirstOrDefault(element => element.Name.LocalName == "Activator");
            if (activator == null) throw new InvalidOperationException("Manifest.xml is missing Activator.");
            var activatorType = AttributeValue(activator, "Type");
            _bundles.Add(new ReflectiveBundle(symbolicName, version, activatorType, assemblyPath));
        }

        public void Start()
        {
            foreach (var bundle in _bundles)
            {
                bundle.Start(_context);
            }
        }

        public void Stop()
        {
            for (var index = _bundles.Count - 1; index >= 0; index--)
            {
                _bundles[index].Stop(_context);
            }
        }

        private static string AttributeValue(XElement element, string name)
        {
            var attribute = element.Attributes().FirstOrDefault(item => item.Name.LocalName == name);
            var value = attribute == null ? "" : attribute.Value.Trim();
            if (value.Length == 0) throw new InvalidOperationException("Bundle attribute " + name + " is missing.");
            return value;
        }
    }

    internal sealed class BundleContext : IBundleContext
    {
        private readonly Dictionary<Type, object> _services = new Dictionary<Type, object>();

        public void AddService(Type serviceType, object instance)
        {
            if (serviceType == null) throw new ArgumentNullException("serviceType");
            if (instance == null) throw new ArgumentNullException("instance");
            _services[serviceType] = instance;
        }

        public object GetFirstOrDefaultService(Type serviceType)
        {
            if (serviceType == null) return null;
            object instance;
            return _services.TryGetValue(serviceType, out instance) ? instance : null;
        }

        public T GetFirstOrDefaultService<T>() where T : class
        {
            return GetFirstOrDefaultService(typeof(T)) as T;
        }
    }

    internal sealed class ReflectiveBundle
    {
        private readonly string _activatorTypeName;
        private readonly string _assemblyPath;
        private IBundleActivator _activator;

        public ReflectiveBundle(string symbolicName, string version, string activatorTypeName, string assemblyPath)
        {
            SymbolicName = symbolicName;
            Version = version;
            _activatorTypeName = activatorTypeName;
            _assemblyPath = assemblyPath;
        }

        public string SymbolicName { get; private set; }

        public string Version { get; private set; }

        public void Start(IBundleContext context)
        {
            EnsureActivator();
            _activator.Start(context);
        }

        public void Stop(IBundleContext context)
        {
            if (_activator == null) return;
            _activator.Stop(context);
        }

        private void EnsureActivator()
        {
            if (_activator != null) return;
            var assembly = Assembly.LoadFrom(_assemblyPath);
            var type = assembly.GetType(_activatorTypeName, true);
            var created = Activator.CreateInstance(type);
            _activator = created as IBundleActivator;
            if (_activator == null)
            {
                throw new InvalidOperationException(_activatorTypeName + " does not implement IBundleActivator.");
            }
        }
    }
}
