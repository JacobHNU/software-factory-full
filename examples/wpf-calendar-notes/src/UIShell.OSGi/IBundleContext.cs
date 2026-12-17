using System;

namespace UIShell.OSGi
{
    public interface IBundleContext
    {
        void AddService(Type serviceType, object instance);

        object GetFirstOrDefaultService(Type serviceType);

        T GetFirstOrDefaultService<T>() where T : class;
    }
}
