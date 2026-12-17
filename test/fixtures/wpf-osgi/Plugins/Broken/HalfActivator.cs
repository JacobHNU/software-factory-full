using UIShell.OSGi;

namespace Demo.Plugins.Broken
{
    public class HalfActivator
    {
        public void Start(IBundleContext context)
        {
            var view = new OrderListView();
        }
    }
}
